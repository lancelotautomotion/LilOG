import { CATEGORIES, categoryForProduct } from "@/lib/categories";
import { DICT } from "@/lib/i18n";
import { compareSizes } from "@/lib/sizes";
import { gidNumber, ONE_SIZE_LABEL, type CatalogueProduct } from "./catalogue";

/* ══════════════════════════════════════════════════════════════
   INVENTORY.DLL — moteur d'inventaire, pur et testé

   Entrée : le catalogue Shopify (une lecture partagée) et, plus tard,
   les coûts d'achat de la couche interne. Sortie : des lignes de stock
   par variante, et des fonctions d'agrégat appelées à l'identique par
   le serveur (cockpit) et par le navigateur (filtres) — un seul calcul,
   donc un seul chiffre, où qu'il s'affiche.

   Règles :
   • une pièce compte au stock si la fiche est en vente (ACTIVE ou
     UNLISTED), suivie par Shopify et en quantité > 0 ;
   • une quantité non suivie reste INCONNUE : elle n'est jamais supposée
     valoir 1, elle est montrée à part ;
   • un coût absent n'est jamais 0 : la valeur d'achat et la marge
     potentielle ne portent que sur les pièces dont le coût est connu, et
     la couverture le dit ;
   • les montants se somment en centimes, pour qu'un total ne dépende pas
     de l'ordre des lignes.
   ══════════════════════════════════════════════════════════════ */

export type StockState =
  /** En vente, suivie, quantité > 0. */
  | "stock"
  /** Brouillon : en préparation, pas encore en ligne. */
  | "draft"
  /** En vente, quantité suivie à 0 (ou négative) : vendue. */
  | "sold"
  /** En vente, quantité non suivie ou illisible. */
  | "untracked";

export const NO_CATEGORY = "none";

export interface StockLine {
  /** Identifiants numériques Shopify (fiche, variante). */
  productId: string;
  variantId: string;
  handle: string;
  title: string;
  /** Titre de variante, absent pour une fiche à variante unique. */
  variant: string | null;
  sku: string | null;
  image: string | null;
  /** Clé de rayon du site (`tops`, `knitwear`…) ou `none`. */
  category: string;
  productType: string;
  /** « M », « 38 », « S/M », « TU » ; null : taille non renseignée. */
  size: string | null;
  state: StockState;
  /** Quantité Shopify ; null si non suivie ou illisible. */
  quantity: number | null;
  /** Prix de vente affiché (TTC). */
  price: number | null;
  /** Coût d'achat unitaire connu, sinon null (jamais 0 par défaut). */
  cost: number | null;
  /** Jours depuis la mise en ligne (la création pour un brouillon). */
  ageDays: number;
  createdAt: number;
}

export interface StockOptions {
  now: number;
  /** Coût d'achat unitaire saisi d'une variante (identifiant numérique), ou null
   *  s'il n'a jamais été saisi. Zéro n'arrive que saisi tel quel (pièce offerte). */
  costOf?: (variantId: string, productId: string) => number | null;
}

const DAY_MS = 86_400_000;
const SELLING = new Set(["ACTIVE", "UNLISTED"]);

function stateOf(status: string, tracked: boolean | null, quantity: number | null): StockState | null {
  if (status === "DRAFT") return "draft";
  if (!SELLING.has(status)) return null;
  if (tracked !== true || quantity === null) return "untracked";
  return quantity > 0 ? "stock" : "sold";
}

/** Lignes de stock, une par variante des fiches en vente ou en préparation. */
export function stockLines(products: CatalogueProduct[], { now, costOf }: StockOptions): StockLine[] {
  const out: StockLine[] = [];
  for (const p of products) {
    if (p.giftCard) continue;
    const category = categoryForProduct(p.collections, p.productType)?.catKey ?? NO_CATEGORY;
    const since = p.status === "DRAFT" ? p.createdAt : (p.publishedAt ?? p.createdAt);
    const ageDays = Math.max(0, Math.floor((now - since) / DAY_MS));
    const productId = gidNumber(p.id);
    const single = p.variants.length === 1 && !p.moreVariants;
    for (const v of p.variants) {
      const state = stateOf(p.status, v.tracked, v.quantity);
      if (!state) continue;
      const variantId = gidNumber(v.id);
      const cost = costOf ? costOf(variantId, productId) : null;
      out.push({
        productId,
        variantId,
        handle: p.handle,
        title: p.title,
        variant: single || /^default title$/i.test(v.title) ? null : v.title,
        sku: v.sku,
        image: p.image,
        category,
        productType: p.productType,
        size: v.size,
        state,
        quantity: v.tracked === true ? v.quantity : null,
        price: v.price,
        cost: cost !== null && Number.isFinite(cost) && cost >= 0 ? cost : null,
        ageDays,
        createdAt: p.createdAt,
      });
    }
  }
  return out;
}

/* ── Agrégats ─────────────────────────────────────────────────────────── */

const cents = (n: number) => Math.round(n * 100);

export interface StockSummary {
  /** Pièces en stock (somme des quantités suivies > 0). */
  pieces: number;
  /** Fiches ayant au moins une pièce en stock. */
  references: number;
  /** Variantes en stock. */
  variants: number;
  /** Valeur commerciale : prix affiché × quantité. */
  commercialValue: number;
  /** Pièces en stock sans prix lisible (hors valeur commerciale). */
  unpricedPieces: number;
  /** Valeur d'achat des pièces dont le coût est connu. */
  acquisitionValue: number;
  /** Pièces dont le coût est connu. */
  costedPieces: number;
  /** Pièces en stock sans coût d'achat. */
  missingCostPieces: number;
  /** Fiches en stock ayant au moins une pièce sans coût. */
  missingCostReferences: number;
  /** Valeur commerciale des pièces sans coût : l'enjeu de la saisie. */
  missingCostValue: number;
  /** Part des pièces dont le coût est connu (0 → 1) ; null sans stock. */
  costCoverage: number | null;
  /** Marge brute potentielle : (prix − coût) × quantité, pièces au coût connu. */
  potentialMargin: number | null;
  /** Taux de marge potentielle sur ces mêmes pièces. */
  potentialMarginRate: number | null;
  /** Pièces en stock dont la taille n'est pas renseignée. */
  sizeMissingPieces: number;
  /** Fiches en vente dont Shopify ne suit pas la quantité. */
  untrackedReferences: number;
  /** Brouillons : fiches et pièces connues. */
  draftReferences: number;
  draftPieces: number;
  /** Fiches en vente vendues (quantité 0). */
  soldReferences: number;
}

export function summarize(lines: readonly StockLine[]): StockSummary {
  let pieces = 0;
  let variants = 0;
  let commercial = 0;
  let unpriced = 0;
  let acquisition = 0;
  let costed = 0;
  let missingValue = 0;
  let marginC = 0;
  let marginBase = 0;
  let sizeMissing = 0;
  let draftPieces = 0;
  const refs = new Set<string>();
  const missingRefs = new Set<string>();
  const untracked = new Set<string>();
  const drafts = new Set<string>();
  const sold = new Set<string>();

  for (const l of lines) {
    if (l.state === "draft") {
      drafts.add(l.productId);
      draftPieces += Math.max(0, l.quantity ?? 0);
      continue;
    }
    if (l.state === "untracked") {
      untracked.add(l.productId);
      continue;
    }
    if (l.state === "sold") {
      sold.add(l.productId);
      continue;
    }
    const q = l.quantity ?? 0;
    pieces += q;
    variants += 1;
    refs.add(l.productId);
    if (l.size === null) sizeMissing += q;
    if (l.price === null) unpriced += q;
    else commercial += cents(l.price) * q;
    if (l.cost === null) {
      missingRefs.add(l.productId);
      if (l.price !== null) missingValue += cents(l.price) * q;
    } else {
      costed += q;
      acquisition += cents(l.cost) * q;
      if (l.price !== null) {
        marginC += (cents(l.price) - cents(l.cost)) * q;
        marginBase += cents(l.price) * q;
      }
    }
  }

  /* Une fiche en vente compte « vendue » seulement si aucune de ses
     variantes n'est encore en stock. */
  for (const id of refs) sold.delete(id);

  return {
    pieces,
    references: refs.size,
    variants,
    commercialValue: commercial / 100,
    unpricedPieces: unpriced,
    acquisitionValue: acquisition / 100,
    costedPieces: costed,
    missingCostPieces: pieces - costed,
    missingCostReferences: missingRefs.size,
    missingCostValue: missingValue / 100,
    costCoverage: pieces > 0 ? costed / pieces : null,
    potentialMargin: costed > 0 ? marginC / 100 : null,
    potentialMarginRate: marginBase > 0 ? marginC / marginBase : null,
    sizeMissingPieces: sizeMissing,
    untrackedReferences: untracked.size,
    draftReferences: drafts.size,
    draftPieces,
    soldReferences: sold.size,
  };
}

/* ── Rayons et tailles ────────────────────────────────────────────────── */

const CATEGORY_ORDER = [...CATEGORIES.map((c) => c.catKey), NO_CATEGORY];

export function categoryLabel(key: string): string {
  if (key === NO_CATEGORY) return "Sans rayon";
  return (DICT.fr.cat as Record<string, string>)[key] ?? key;
}

/** Rayons connus, dans l'ordre du site. */
export function categoryKeys(): string[] {
  return CATEGORY_ORDER;
}

/** Clé de colonne de taille : la taille, ou `?` quand elle manque. */
export const UNKNOWN_SIZE = "?";

export function sizeKey(size: string | null): string {
  return size ?? UNKNOWN_SIZE;
}

/** Ordre de port, taille unique ensuite, taille inconnue en dernier. */
export function compareSizeKeys(a: string, b: string): number {
  const rank = (k: string) => (k === UNKNOWN_SIZE ? 2 : k === ONE_SIZE_LABEL ? 1 : 0);
  const ra = rank(a);
  const rb = rank(b);
  if (ra !== rb) return ra - rb;
  if (ra > 0) return 0;
  const head = (k: string) => k.split("/")[0];
  return compareSizes(head(a), head(b)) || a.localeCompare(b);
}

export interface SizeCell {
  size: string;
  pieces: number;
}

export interface CategoryStock {
  key: string;
  label: string;
  summary: StockSummary;
  /** Pièces en stock par taille, dans l'ordre de port. */
  sizes: SizeCell[];
}

/** Stock par rayon (rayons présents dans les lignes), chacun détaillé par taille. */
export function byCategory(lines: readonly StockLine[]): CategoryStock[] {
  const groups = new Map<string, StockLine[]>();
  for (const l of lines) {
    const g = groups.get(l.category);
    if (g) g.push(l);
    else groups.set(l.category, [l]);
  }
  const out: CategoryStock[] = [];
  for (const key of [...groups.keys()].sort((a, b) => rankOf(a) - rankOf(b))) {
    const group = groups.get(key) as StockLine[];
    out.push({
      key,
      label: categoryLabel(key),
      summary: summarize(group),
      sizes: sizesOf(group),
    });
  }
  return out;
}

function rankOf(key: string): number {
  const i = CATEGORY_ORDER.indexOf(key);
  return i === -1 ? CATEGORY_ORDER.length : i;
}

/** Pièces en stock par taille (lignes en stock seulement). */
export function sizesOf(lines: readonly StockLine[]): SizeCell[] {
  const counts = new Map<string, number>();
  for (const l of lines) {
    if (l.state !== "stock") continue;
    const k = sizeKey(l.size);
    counts.set(k, (counts.get(k) ?? 0) + (l.quantity ?? 0));
  }
  return [...counts.entries()]
    .filter(([, n]) => n > 0)
    .map(([size, pieces]) => ({ size, pieces }))
    .sort((a, b) => compareSizeKeys(a.size, b.size));
}
