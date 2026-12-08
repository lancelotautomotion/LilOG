import { categoryLabel, NO_CATEGORY, type StockLine } from "./inventory";
import { regimeAt, untax, type FiscalPeriod } from "./fiscal";
import type { CostAt } from "./cost-timeline";

/* ══════════════════════════════════════════════════════════════
   FINANCE.DLL — journal des ventes et marge réalisée, purs et testés

   Le journal n'est pas recopié de Shopify dans une base : il se
   recalcule à partir des commandes (Shopify, source de vérité du
   commerce) et du registre des coûts (base interne, en ajout seul).
   Mêmes commandes, mêmes saisies → même marge, au centime, quel que
   soit le moment du calcul. Pas de seconde synchronisation à tenir.

   Règles, ligne de commande par ligne de commande :
   • chiffre d'affaires d'une ligne = montant après remises, moins ses
     remboursements ; le TTC passe au HT selon le régime de TVA de la
     date de la commande ;
   • une pièce rendue et remise en stock sort du coût des ventes ; une
     pièce remboursée sans retour en stock y reste (c'est une perte) ;
   • coût des ventes = coût unitaire en vigueur à la date de la vente
     (cost-timeline) × quantité gardée. Coût inconnu → ligne « non
     couverte » : ni coût ni marge inventés, la couverture le dit ;
   • les remboursements sont rattachés à la période de la commande,
     comme le CA net du tableau de bord.
   ══════════════════════════════════════════════════════════════ */

export interface OrderInput {
  id: string;
  name: string;
  createdAt: number;
  cancelled: boolean;
  lines: { variantId: string | null; title: string; quantity: number; revenue: number }[];
}

export interface RefundInput {
  orderId: string;
  variantId: string | null;
  quantity: number;
  /** Montant remboursé pour ces pièces (TTC). */
  amount: number;
  /** Pièces remises en stock (retour) ; sinon remboursement sans retour. */
  restocked: boolean;
}

export interface SaleContext {
  /** Coût unitaire (centimes) d'une variante à l'instant t. */
  costAt: (variantId: string, t: number) => CostAt | null;
  /** Fiche d'une variante, si elle existe encore dans le catalogue. */
  productOf: (variantId: string) => { productId: string; category: string; listedAt: number | null } | null;
  fiscal?: readonly FiscalPeriod[];
}

export interface SaleLine {
  orderId: string;
  orderName: string;
  createdAt: number;
  variantId: string | null;
  productId: string | null;
  title: string;
  category: string;
  /** Quantité vendue et gardée (retours remis en stock déduits). */
  quantity: number;
  /** Quantité rendue et remise en stock. */
  returned: number;
  /** CA TTC de la ligne, remboursements déduits (centimes). */
  ttcCents: number;
  htCents: number | null;
  vatCents: number | null;
  unitCostCents: number | null;
  cogsCents: number | null;
  marginCents: number | null;
  /** Coût saisi après la vente (il était inconnu ce jour-là). */
  backfilled: boolean;
  /** Jours entre la mise en ligne et la vente, si connus. */
  daysToSell: number | null;
}

const cents = (euros: number) => Math.round(euros * 100);
const DAY_MS = 86_400_000;

/** Ventes de pièces des commandes non annulées, une ligne par ligne de commande. */
export function saleLines(
  orders: readonly OrderInput[],
  refunds: readonly RefundInput[],
  ctx: SaleContext,
): SaleLine[] {
  /* Remboursements regroupés par commande et variante. */
  const refundKey = (orderId: string, variantId: string | null) => `${orderId}|${variantId ?? ""}`;
  const refundsBy = new Map<string, { restockedQty: number; amount: number }>();
  for (const r of refunds) {
    const k = refundKey(r.orderId, r.variantId);
    const acc = refundsBy.get(k) ?? { restockedQty: 0, amount: 0 };
    acc.amount += cents(r.amount);
    if (r.restocked) acc.restockedQty += r.quantity;
    refundsBy.set(k, acc);
  }

  const out: SaleLine[] = [];
  for (const o of orders) {
    if (o.cancelled) continue;
    const regime = regimeAt(o.createdAt, ctx.fiscal);
    /* Une même variante peut apparaître sur plusieurs lignes : son
       remboursement s'impute ligne après ligne, sans jamais dépasser ce
       que chaque ligne a rapporté. */
    const pending = new Map<string, { restockedQty: number; amount: number }>();
    for (const l of o.lines) {
      const k = refundKey(o.id, l.variantId);
      if (!pending.has(k)) pending.set(k, { ...(refundsBy.get(k) ?? { restockedQty: 0, amount: 0 }) });
      const refund = pending.get(k) as { restockedQty: number; amount: number };

      const revenue = cents(l.revenue);
      const refundedHere = Math.min(refund.amount, revenue);
      refund.amount -= refundedHere;
      const returned = Math.min(refund.restockedQty, l.quantity);
      refund.restockedQty -= returned;
      const quantity = l.quantity - returned;
      const ttc = revenue - refundedHere;

      const product = l.variantId ? ctx.productOf(l.variantId) : null;
      const cost = l.variantId ? ctx.costAt(l.variantId, o.createdAt) : null;
      const cogs = cost ? cost.cents * quantity : null;
      const { htCents, vatCents } = untax(regime, ttc, cogs);
      out.push({
        orderId: o.id,
        orderName: o.name,
        createdAt: o.createdAt,
        variantId: l.variantId,
        productId: product?.productId ?? null,
        title: l.title,
        category: product?.category ?? NO_CATEGORY,
        quantity,
        returned,
        ttcCents: ttc,
        htCents,
        vatCents,
        unitCostCents: cost?.cents ?? null,
        cogsCents: cogs,
        marginCents: cogs !== null && htCents !== null ? htCents - cogs : null,
        backfilled: cost?.backfilled ?? false,
        daysToSell:
          product?.listedAt != null && o.createdAt >= product.listedAt
            ? Math.floor((o.createdAt - product.listedAt) / DAY_MS)
            : null,
      });
    }
  }
  return out;
}

export interface SalesSummary {
  /** Pièces vendues et gardées. */
  pieces: number;
  returned: number;
  /** CA des pièces, TTC et HT, remboursements déduits (euros). */
  revenueTtc: number;
  revenueHt: number;
  /** Part du CA TTC dont le HT est calculable. */
  htCoverage: number | null;
  vat: number;
  /** Coût des pièces vendues (coût connu seulement). */
  cogs: number;
  /** Marge brute réalisée sur les ventes au coût connu. */
  margin: number | null;
  /** Taux de marge sur le CA HT de ces mêmes ventes. */
  marginRate: number | null;
  /** Part du CA TTC dont le coût d'achat est connu. */
  costCoverage: number | null;
  /** Ventes sans coût connu : nombre de lignes et CA TTC. */
  uncostedLines: number;
  uncostedRevenue: number;
  /** Lignes dont le coût a été saisi après la vente. */
  backfilledLines: number;
  /** Délai médian de vente (jours en ligne avant la vente). */
  medianDaysToSell: number | null;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

export function summarizeSales(lines: readonly SaleLine[]): SalesSummary {
  let pieces = 0;
  let returned = 0;
  let ttc = 0;
  let ht = 0;
  let htKnownTtc = 0;
  let vat = 0;
  let cogs = 0;
  let margin = 0;
  let marginBase = 0;
  let costedTtc = 0;
  let uncosted = 0;
  let uncostedTtc = 0;
  let backfilled = 0;
  let costedLines = 0;
  const days: number[] = [];
  for (const l of lines) {
    pieces += l.quantity;
    returned += l.returned;
    ttc += l.ttcCents;
    if (l.htCents !== null) {
      ht += l.htCents;
      htKnownTtc += l.ttcCents;
      vat += l.vatCents ?? 0;
    }
    if (l.cogsCents !== null) {
      cogs += l.cogsCents;
      costedTtc += l.ttcCents;
      if (l.marginCents !== null && l.htCents !== null) {
        margin += l.marginCents;
        marginBase += l.htCents;
        costedLines += 1;
      }
    } else if (l.quantity > 0 || l.ttcCents !== 0) {
      uncosted += 1;
      uncostedTtc += l.ttcCents;
    }
    if (l.backfilled) backfilled += 1;
    if (l.daysToSell !== null && l.quantity > 0) days.push(l.daysToSell);
  }
  return {
    pieces,
    returned,
    revenueTtc: ttc / 100,
    revenueHt: ht / 100,
    htCoverage: ttc !== 0 ? htKnownTtc / ttc : null,
    vat: vat / 100,
    cogs: cogs / 100,
    margin: costedLines > 0 ? margin / 100 : null,
    marginRate: marginBase > 0 ? margin / marginBase : null,
    costCoverage: ttc !== 0 ? costedTtc / ttc : null,
    uncostedLines: uncosted,
    uncostedRevenue: uncostedTtc / 100,
    backfilledLines: backfilled,
    medianDaysToSell: median(days),
  };
}

export interface CategorySales {
  key: string;
  label: string;
  summary: SalesSummary;
}

export function salesByCategory(lines: readonly SaleLine[]): CategorySales[] {
  const groups = new Map<string, SaleLine[]>();
  for (const l of lines) {
    const g = groups.get(l.category);
    if (g) g.push(l);
    else groups.set(l.category, [l]);
  }
  return [...groups.entries()]
    .map(([key, ls]) => ({ key, label: categoryLabel(key), summary: summarizeSales(ls) }))
    .sort((a, b) => b.summary.revenueTtc - a.summary.revenueTtc || a.key.localeCompare(b.key));
}

/** Marge réalisée par commande (centimes), pour tracer une courbe. */
export function marginByOrder(lines: readonly SaleLine[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const l of lines) if (l.marginCents !== null) out.set(l.orderId, (out.get(l.orderId) ?? 0) + l.marginCents);
  return out;
}

/* ── Âge du stock et capital immobilisé ───────────────────────────────── */

export const AGE_BUCKETS = [
  { key: "0-30", label: "moins de 30 j", max: 30 },
  { key: "31-90", label: "31 à 90 j", max: 90 },
  { key: "91-180", label: "91 à 180 j", max: 180 },
  { key: "180+", label: "plus de 180 j", max: Infinity },
] as const;

export interface AgeBucket {
  key: string;
  label: string;
  pieces: number;
  /** Valeur au coût d'achat des pièces au coût connu. */
  costValue: number;
  costedPieces: number;
  commercialValue: number;
}

/** Stock en vente réparti par ancienneté de mise en ligne. */
export function stockAging(lines: readonly StockLine[]): AgeBucket[] {
  const out = AGE_BUCKETS.map((b) => ({ key: b.key, label: b.label, pieces: 0, cost: 0, costed: 0, commercial: 0 }));
  for (const l of lines) {
    if (l.state !== "stock") continue;
    const q = l.quantity ?? 0;
    const i = AGE_BUCKETS.findIndex((b) => l.ageDays <= b.max);
    const b = out[i];
    b.pieces += q;
    if (l.price !== null) b.commercial += cents(l.price) * q;
    if (l.cost !== null) {
      b.cost += cents(l.cost) * q;
      b.costed += q;
    }
  }
  return out.map((b) => ({
    key: b.key,
    label: b.label,
    pieces: b.pieces,
    costValue: b.cost / 100,
    costedPieces: b.costed,
    commercialValue: b.commercial / 100,
  }));
}
