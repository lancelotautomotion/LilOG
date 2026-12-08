import { categoryKeys, sizeKey, type StockLine, type StockState } from "./inventory";

/* ══════════════════════════════════════════════════════════════
   Filtres de l'inventaire (module 02), lus dans l'adresse

   `/admin/stock?cat=tops&size=S&state=stock&q=levis&sort=old` : un
   filtre se partage par lien, et toute valeur inconnue est ignorée
   plutôt que de casser la page.
   ══════════════════════════════════════════════════════════════ */

export const STATE_FILTERS = ["stock", "draft", "untracked", "sold", "all"] as const;
export type StateFilter = (typeof STATE_FILTERS)[number];

export const STATE_LABELS: Record<StateFilter, string> = {
  stock: "En stock",
  draft: "En préparation",
  untracked: "Quantité non suivie",
  sold: "Vendues",
  all: "Tout",
};

export const SORTS = ["new", "old", "price-desc", "price-asc", "qty"] as const;
export type StockSort = (typeof SORTS)[number];

export const SORT_LABELS: Record<StockSort, string> = {
  new: "Plus récentes",
  old: "Plus anciennes",
  "price-desc": "Prix décroissant",
  "price-asc": "Prix croissant",
  qty: "Quantité",
};

export interface StockFilter {
  cat: string | null;
  /** Clé de taille (`?` : non renseignée). */
  size: string | null;
  state: StateFilter;
  q: string;
  sort: StockSort;
  /** `missing` : seulement les pièces sans coût d'achat. */
  cost: "all" | "missing";
}

export const DEFAULT_FILTER: StockFilter = {
  cat: null,
  size: null,
  state: "stock",
  q: "",
  sort: "new",
  cost: "all",
};

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export function parseStockFilter(sp: Record<string, string | string[] | undefined>): StockFilter {
  const cat = one(sp.cat);
  const size = one(sp.size)?.trim().toUpperCase();
  const state = one(sp.state);
  const sort = one(sp.sort);
  const q = one(sp.q)?.trim() ?? "";
  return {
    cat: cat && categoryKeys().includes(cat) ? cat : null,
    size: size && size.length <= 16 && /^[\p{L}\p{N}/.\-? ]+$/u.test(size) ? size : null,
    state: (STATE_FILTERS as readonly string[]).includes(state ?? "") ? (state as StateFilter) : "stock",
    q: q.slice(0, 60),
    sort: (SORTS as readonly string[]).includes(sort ?? "") ? (sort as StockSort) : "new",
    cost: one(sp.cost) === "missing" ? "missing" : "all",
  };
}

export function stockFilterQuery(f: StockFilter): string {
  const p = new URLSearchParams();
  if (f.cat) p.set("cat", f.cat);
  if (f.size) p.set("size", f.size);
  if (f.state !== DEFAULT_FILTER.state) p.set("state", f.state);
  if (f.q) p.set("q", f.q);
  if (f.sort !== DEFAULT_FILTER.sort) p.set("sort", f.sort);
  if (f.cost !== DEFAULT_FILTER.cost) p.set("cost", f.cost);
  return p.toString();
}

const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

/** Recherche plein texte : titre, variante, SKU, type. Tous les mots doivent figurer. */
export function matchesQuery(l: StockLine, q: string): boolean {
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const hay = fold([l.title, l.variant ?? "", l.sku ?? "", l.productType, l.handle].join(" "));
  return words.every((w) => hay.includes(w));
}

/** Rayon, taille et recherche : ce qui borne les chiffres affichés. */
export function scopeLines(lines: readonly StockLine[], f: Pick<StockFilter, "cat" | "size" | "q">): StockLine[] {
  return lines.filter(
    (l) => (!f.cat || l.category === f.cat) && (!f.size || sizeKey(l.size) === f.size) && matchesQuery(l, f.q),
  );
}

export function matchesState(state: StockState, f: StateFilter): boolean {
  return f === "all" || state === f;
}

/** Disponibilité et coût : ce qui borne la liste détaillée, pas les chiffres. */
export function listLines(lines: readonly StockLine[], f: Pick<StockFilter, "state" | "cost">): StockLine[] {
  return lines.filter((l) => matchesState(l.state, f.state) && (f.cost === "all" || l.cost === null));
}

export function sortLines(lines: readonly StockLine[], sort: StockSort): StockLine[] {
  const out = [...lines];
  const byNew = (a: StockLine, b: StockLine) => b.createdAt - a.createdAt || a.title.localeCompare(b.title);
  const price = (l: StockLine) => l.price ?? -1;
  switch (sort) {
    case "old":
      return out.sort((a, b) => b.ageDays - a.ageDays || byNew(b, a));
    case "price-desc":
      return out.sort((a, b) => price(b) - price(a) || byNew(a, b));
    case "price-asc":
      return out.sort((a, b) => price(a) - price(b) || byNew(a, b));
    case "qty":
      return out.sort((a, b) => (b.quantity ?? -1) - (a.quantity ?? -1) || byNew(a, b));
    default:
      return out.sort((a, b) => a.ageDays - b.ageDays || byNew(a, b));
  }
}
