import { parseCostInput } from "./costs";

/* ══════════════════════════════════════════════════════════════
   Lots d'achat : un prix payé pour plusieurs pièces, réparti au centime

   Exemple : 30 pièces achetées 200 € en vide-dressing, plus 12 € de
   transport. Le coût de revient (212 €) se répartit sur les pièces :
   • « égale »   : la même part pour chacune ;
   • « au prix » : au prorata du prix de vente affiché (une robe à 80 €
                   porte plus du lot qu'un t-shirt à 15 €).
   La somme des parts vaut exactement le total : les centimes restants
   vont, un par un, aux pièces dont la part théorique avait la plus
   grande fraction perdue (méthode du plus fort reste), à égalité dans
   l'ordre des identifiants. Même lot, même répartition, toujours.
   ══════════════════════════════════════════════════════════════ */

export const ALLOCATIONS = ["equal", "price"] as const;
export type Allocation = (typeof ALLOCATIONS)[number];

export const ALLOCATION_LABELS: Record<Allocation, string> = {
  equal: "Parts égales",
  price: "Au prorata du prix de vente",
};

export interface LotItemInput {
  variantId: string;
  productId: string;
  /** Prix de vente affiché (centimes), requis pour une répartition au prix. */
  priceCents: number | null;
}

export const MAX_LOT_ITEMS = 300;

/** Parts de `totalCents` par variante ; null si la répartition est impossible. */
export function allocateLot(
  totalCents: number,
  items: readonly LotItemInput[],
  mode: Allocation,
): Map<string, number> | null {
  if (items.length === 0 || totalCents < 0 || !Number.isInteger(totalCents)) return null;
  const sorted = [...items].sort((a, b) => cmpId(a.variantId, b.variantId));
  let weights: number[];
  if (mode === "equal") weights = sorted.map(() => 1);
  else {
    if (sorted.some((i) => i.priceCents === null || i.priceCents <= 0)) return null;
    weights = sorted.map((i) => i.priceCents as number);
  }
  const sum = weights.reduce((s, w) => s + w, 0);
  const exact = weights.map((w) => (totalCents * w) / sum);
  const base = exact.map(Math.floor);
  let rest = totalCents - base.reduce((s, v) => s + v, 0);
  const order = exact.map((v, i) => ({ i, frac: v - base[i] })).sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const { i } of order) {
    if (rest <= 0) break;
    base[i] += 1;
    rest -= 1;
  }
  return new Map(sorted.map((item, i) => [item.variantId, base[i]]));
}

/* Identifiants numériques, comparés comme des nombres. */
function cmpId(a: string, b: string): number {
  return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
}

export interface LotInput {
  label: string;
  supplier: string | null;
  /** AAAA-MM-JJ */
  purchasedOn: string;
  totalCents: number;
  feesCents: number;
  allocation: Allocation;
  note: string | null;
  items: { variantId: string; productId: string }[];
}

const ID = /^\d{1,20}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function text(raw: unknown, max: number): string | null {
  if (typeof raw !== "string") return null;
  // Texte libre affiché dans la console : sans caractères de contrôle.
  const v = raw
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .trim()
    .slice(0, max);
  return v || null;
}

/** Revalide un lot reçu d'une Server Action. `today` : AAAA-MM-JJ (Paris). */
export function validateLot(raw: unknown, today: string): { lot: LotInput } | { error: string } {
  const r = (raw ?? {}) as Record<string, unknown>;
  const label = text(r.label, 80);
  if (!label) return { error: "Donner un nom au lot." };
  const purchasedOn = typeof r.purchasedOn === "string" && DAY.test(r.purchasedOn) ? r.purchasedOn : null;
  if (!purchasedOn || Number.isNaN(Date.parse(purchasedOn)) || purchasedOn > today || purchasedOn < "2015-01-01") {
    return { error: "Date d'achat invalide." };
  }
  const total = parseCostInput(r.total);
  if (total === null) return { error: "Montant payé illisible (exemple : 200 ou 199,90)." };
  const fees = r.fees === undefined || r.fees === null || r.fees === "" ? 0 : parseCostInput(r.fees);
  if (fees === null) return { error: "Frais illisibles (exemple : 12,50)." };
  const allocation = (ALLOCATIONS as readonly unknown[]).includes(r.allocation) ? (r.allocation as Allocation) : null;
  if (!allocation) return { error: "Mode de répartition inconnu." };
  if (!Array.isArray(r.items) || r.items.length === 0) return { error: "Choisir au moins une pièce." };
  if (r.items.length > MAX_LOT_ITEMS) return { error: `Au plus ${MAX_LOT_ITEMS} pièces par lot.` };
  const seen = new Set<string>();
  const items: LotInput["items"] = [];
  for (const it of r.items as unknown[]) {
    const o = (it ?? {}) as Record<string, unknown>;
    const variantId = typeof o.variantId === "string" ? o.variantId : "";
    const productId = typeof o.productId === "string" ? o.productId : "";
    if (!ID.test(variantId) || !ID.test(productId)) return { error: "Pièce inconnue dans la sélection." };
    if (seen.has(variantId)) continue;
    seen.add(variantId);
    items.push({ variantId, productId });
  }
  return {
    lot: {
      label,
      supplier: text(r.supplier, 80),
      purchasedOn,
      totalCents: total,
      feesCents: fees,
      allocation,
      note: text(r.note, 200),
      items,
    },
  };
}
