import "server-only";
import { loadCostBook, salesOf, type CostBook } from "@/lib/admin/sales";
import { shopifyAdminBase } from "@/lib/admin/stock";
import { adminConfigured, fetchCatalogue, fetchOrders, ShopifyDataError } from "@/lib/dashboard/shopify-data";
import { bucketIndex, parisMidnight, type Period } from "@/lib/dashboard/periods";
import type { Metric, PeriodInfo } from "@/lib/dashboard/types";
import { db } from "@/lib/db/client";
import { listLots, type LotRow } from "@/lib/db/lots";
import { currentCost } from "@/lib/ops/cost-timeline";
import {
  salesByCategory,
  stockAging,
  summarizeSales,
  type AgeBucket,
  type SaleLine,
  type SalesSummary,
} from "@/lib/ops/finance";
import { regimeAt, type RegimeKind } from "@/lib/ops/fiscal";
import {
  byCategory,
  categoryLabel,
  stockLines,
  summarize,
  type StockLine,
  type StockSummary,
} from "@/lib/ops/inventory";
import type { Allocation } from "@/lib/ops/lots";

/* ══════════════════════════════════════════════════════════════
   FINANCE.EXE — données du module 03 · Finance & Profitability

   Sources : commandes et catalogue Shopify (mêmes lectures, mêmes
   caches que le reste de la console), registre des coûts et lots
   d'achat de la base interne. Tous les montants viennent du moteur
   pur `@/lib/ops/finance` : aucun chiffre n'est calculé ailleurs.
   ══════════════════════════════════════════════════════════════ */

const DAY_MS = 86_400_000;
const CURRENCY = "EUR";
const MAX_UNCOSTED = 40;

export interface CategoryFinance {
  key: string;
  label: string;
  sales: SalesSummary | null;
  stock: { pieces: number; acquisitionValue: number; costedPieces: number; commercialValue: number };
}

export interface UncostedSale {
  variantId: string | null;
  productId: string | null;
  title: string;
  orderName: string;
  createdAt: number;
  revenue: number;
}

export interface LotView {
  id: string;
  label: string;
  supplier: string | null;
  purchasedOn: string;
  total: number;
  fees: number;
  allocation: Allocation;
  note: string | null;
  pieces: number;
  /** Pièces encore au catalogue (en vente ou brouillon), épuisées, et archivées ou supprimées. */
  inStock: number;
  soldOut: number;
  missing: number;
  /** Valeur de vente des pièces encore en stock. */
  commercialValue: number;
}

export interface Investment {
  /** Lots achetés dans la période (prix + frais). */
  lots: number;
  lotsCost: number;
  lotPieces: number;
  /** Pièces créées dans la période, hors lot : nombre, au coût connu, coût cumulé. */
  pieces: number;
  costedPieces: number;
  piecesCost: number;
}

export interface FinancePayload {
  generatedAt: number;
  currency: string;
  status: "ok" | "unconfigured" | "error";
  message?: string;
  period: Pick<PeriodInfo, "key" | "label" | "start" | "end" | "prevStart" | "prevEnd" | "bucketLabels">;
  /** Base interne : "ok" (saisie possible), "off" (non configurée), "error" (injoignable). */
  db: CostBook["status"];
  notices: string[];
  regime: { kind: RegimeKind; label: string };
  sales: SalesSummary;
  prevSales: SalesSummary;
  revenue: Metric;
  margin: Metric;
  categories: CategoryFinance[];
  uncosted: UncostedSale[];
  stock: StockSummary;
  aging: AgeBucket[];
  investment: Investment;
  lots: LotView[];
  /** Variantes déjà rattachées à un lot (une pièce n'entre que dans un lot). */
  lotVariants: string[];
  adminBase: string | null;
}

function lineMetric(cur: SaleLine[], prev: SaleLine[], p: Period, fn: (l: SaleLine) => number | null): Metric {
  const series = (lines: SaleLine[], isPrev: boolean) => {
    const out = new Array((isPrev ? p.prevBuckets : p.buckets).length).fill(0);
    for (const l of lines) {
      const v = fn(l);
      if (v === null) continue;
      const i = bucketIndex(p, l.createdAt, isPrev);
      if (i >= 0 && i < out.length) out[i] += v;
    }
    return out.map((c) => c / 100);
  };
  const total = (lines: SaleLine[]) => {
    let any = false;
    let sum = 0;
    for (const l of lines) {
      const v = fn(l);
      if (v === null) continue;
      any = true;
      sum += v;
    }
    return any ? sum / 100 : null;
  };
  return { value: total(cur), prev: total(prev), series: series(cur, false), prevSeries: series(prev, true) };
}

const inPeriod = (t: number, p: Period) => t >= p.start && t < p.end;

function lotViews(lots: LotRow[], lines: Map<string, StockLine>): LotView[] {
  return lots.map((l) => {
    let inStock = 0;
    let soldOut = 0;
    let missing = 0;
    let commercial = 0;
    for (const i of l.items) {
      const s = lines.get(i.variantId);
      if (!s) missing += 1;
      else if (s.state === "sold") soldOut += 1;
      else {
        inStock += 1;
        if (s.state === "stock" && s.price !== null) commercial += Math.round(s.price * 100) * (s.quantity ?? 0);
      }
    }
    return {
      id: l.id,
      label: l.label,
      supplier: l.supplier,
      purchasedOn: l.purchasedOn,
      total: l.totalCents / 100,
      fees: l.feesCents / 100,
      allocation: l.allocation,
      note: l.note,
      pieces: l.items.length,
      inStock,
      soldOut,
      missing,
      commercialValue: commercial / 100,
    };
  });
}

export async function buildFinance(period: Period, fresh = false): Promise<FinancePayload> {
  const now = Date.now();
  const regime = regimeAt(Math.min(period.end - 1, now));
  const empty = summarizeSales([]);
  const base: FinancePayload = {
    generatedAt: now,
    currency: CURRENCY,
    status: "ok",
    period: {
      key: period.key,
      label: period.label,
      start: period.start,
      end: period.end,
      prevStart: period.prevStart,
      prevEnd: period.prevEnd,
      bucketLabels: period.buckets.map((b) => b.label),
    },
    db: "off",
    notices: [],
    regime: { kind: regime.kind, label: regime.label },
    sales: empty,
    prevSales: empty,
    revenue: { value: null, prev: null, series: [], prevSeries: [] },
    margin: { value: null, prev: null, series: [], prevSeries: [] },
    categories: [],
    uncosted: [],
    stock: summarize([]),
    aging: stockAging([]),
    investment: { lots: 0, lotsCost: 0, lotPieces: 0, pieces: 0, costedPieces: 0, piecesCost: 0 },
    lots: [],
    lotVariants: [],
    adminBase: shopifyAdminBase(),
  };
  if (!adminConfigured()) {
    return {
      ...base,
      status: "unconfigured",
      message: "Shopify Admin non configuré : renseigner les identifiants de l'appli dans Vercel.",
    };
  }

  /* Même fenêtre de commandes que le tableau de bord : le cache est partagé. */
  const ordersFrom = Math.min(period.prevStart, now - 30 * DAY_MS);
  const ordersTo = Math.max(period.end, now);
  const bookP = loadCostBook();
  let orders, catalogue;
  try {
    [orders, catalogue] = await Promise.all([fetchOrders(ordersFrom, ordersTo, fresh), fetchCatalogue(fresh)]);
  } catch (err) {
    const message =
      err instanceof ShopifyDataError
        ? err.message
        : "Les données Shopify n'ont pas pu être lues. Réessayer dans un instant.";
    if (!(err instanceof ShopifyDataError)) console.error("[admin/finance]", err);
    return { ...base, status: "error", message };
  }
  const book = await bookP;
  const notices: string[] = [];
  if (book.notice) notices.push(book.notice);
  if (orders.truncated) notices.push("Plus de 3 000 commandes sur la fenêtre : les totaux sont tronqués.");
  if (period.prevStart < now - 60 * DAY_MS) {
    notices.push(
      "Au-delà de 60 jours, Shopify ne renvoie les commandes qu'avec la portée read_all_orders : sans elle, les périodes anciennes paraissent vides.",
    );
  }

  let lots: LotRow[] = [];
  if (book.status === "ok") {
    try {
      lots = await listLots(await db());
    } catch (err) {
      console.error("[admin/finance/lots]", err);
      notices.push("Lots d'achat illisibles pour l'instant.");
    }
  }

  /* Ventes de la période et de la précédente. */
  const kept = orders.orders.filter(
    (o) =>
      !o.cancelled &&
      ((o.createdAt >= period.start && o.createdAt < period.end) ||
        (o.createdAt >= period.prevStart && o.createdAt < period.prevEnd)),
  );
  const read = await salesOf(kept, catalogue.products, book, fresh);
  notices.push(...read.notices);
  const cur = read.lines.filter((l) => inPeriod(l.createdAt, period));
  const prev = read.lines.filter((l) => l.createdAt >= period.prevStart && l.createdAt < period.prevEnd);

  /* Stock : coût courant lu dans le même registre (une seule lecture de la base). */
  const costOf = (variantId: string) => {
    const c = currentCost(book.timelines.get(variantId) ?? null);
    return c === null ? null : c / 100;
  };
  const stock = stockLines(catalogue.products, { now, costOf });
  const inStock = stock.filter((l) => l.state === "stock");
  const byVariant = new Map(stock.map((l) => [l.variantId, l]));

  /* Rayons : ventes de la période et stock actuel, côte à côte. */
  const salesCats = new Map(salesByCategory(cur).map((c) => [c.key, c.summary]));
  const stockCats = new Map(
    byCategory(inStock).map((c) => [
      c.key,
      {
        pieces: c.summary.pieces,
        acquisitionValue: c.summary.acquisitionValue,
        costedPieces: c.summary.costedPieces,
        commercialValue: c.summary.commercialValue,
      },
    ]),
  );
  const categories: CategoryFinance[] = [...new Set([...salesCats.keys(), ...stockCats.keys()])]
    .map((key) => ({
      key,
      label: categoryLabel(key),
      sales: salesCats.get(key) ?? null,
      stock: stockCats.get(key) ?? { pieces: 0, acquisitionValue: 0, costedPieces: 0, commercialValue: 0 },
    }))
    .sort(
      (a, b) =>
        (b.sales?.revenueTtc ?? 0) - (a.sales?.revenueTtc ?? 0) ||
        b.stock.commercialValue - a.stock.commercialValue ||
        a.key.localeCompare(b.key),
    );

  /* Ventes sans coût connu : la marge les ignore, la saisie les rattrape. */
  const uncosted: UncostedSale[] = cur
    .filter((l) => l.cogsCents === null && (l.quantity > 0 || l.ttcCents !== 0))
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, MAX_UNCOSTED)
    .map((l) => ({
      variantId: l.variantId,
      productId: l.productId,
      title: l.title,
      orderName: l.orderName,
      createdAt: l.createdAt,
      revenue: l.ttcCents / 100,
    }));

  /* Investissement de la période : lots achetés, et pièces mises en
     catalogue hors lot (une pièce par variante). */
  const lotVariants = new Set(lots.flatMap((l) => l.items.map((i) => i.variantId)));
  const lotsIn = lots.filter((l) => inPeriod(parisMidnight(l.purchasedOn), period));
  const newPieces = stock.filter((l) => inPeriod(l.createdAt, period) && !lotVariants.has(l.variantId));
  const costed = newPieces.filter((l) => l.cost !== null);
  const investment: Investment = {
    lots: lotsIn.length,
    lotsCost: lotsIn.reduce((s, l) => s + l.totalCents + l.feesCents, 0) / 100,
    lotPieces: lotsIn.reduce((s, l) => s + l.items.length, 0),
    pieces: newPieces.length,
    costedPieces: costed.length,
    piecesCost: costed.reduce((s, l) => s + Math.round((l.cost as number) * 100), 0) / 100,
  };

  return {
    ...base,
    db: book.status,
    notices,
    sales: summarizeSales(cur),
    prevSales: summarizeSales(prev),
    revenue: lineMetric(cur, prev, period, (l) => l.htCents),
    margin: lineMetric(cur, prev, period, (l) => l.marginCents),
    categories,
    uncosted,
    stock: summarize(stock),
    aging: stockAging(stock),
    investment,
    lots: lotViews(lots, byVariant),
    lotVariants: [...lotVariants],
  };
}
