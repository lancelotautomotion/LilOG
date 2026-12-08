import { isOneSizeValue, normalizeSize } from "@/lib/sizes";

/* ══════════════════════════════════════════════════════════════
   CATALOGUE.DLL — forme commune du catalogue Shopify côté console

   Une seule lecture Admin du catalogue (shopify-data.ts) nourrit tous
   les modules : radar, top produits, inventaire, tâches. Ce fichier
   n'en garde que la forme et les règles pures (tailles), testables sans
   Shopify, et importables depuis un composant client pour les types.
   ══════════════════════════════════════════════════════════════ */

/** Libellé d'une pièce en taille unique. */
export const ONE_SIZE_LABEL = "TU";

export interface CatalogueVariant {
  id: string;
  title: string;
  sku: string | null;
  price: number | null;
  /** Stock Shopify. Null : illisible (portée read_inventory absente). */
  quantity: number | null;
  /** Shopify suit-il la quantité ? Null : illisible. */
  tracked: boolean | null;
  /** Taille de la variante (« M », « 38 », « TU »). Null : non renseignée. */
  size: string | null;
  /** Coût unitaire saisi dans Shopify (> 0), s'il existe. */
  cost: number | null;
}

export interface CatalogueProduct {
  id: string;
  handle: string;
  title: string;
  /** ACTIVE, DRAFT, ARCHIVED (Shopify). */
  status: string;
  createdAt: number;
  publishedAt: number | null;
  productType: string;
  vendor: string;
  tags: string[];
  image: string | null;
  /** Prix le plus bas des variantes lues. */
  price: number | null;
  totalInventory: number | null;
  tracksInventory: boolean;
  giftCard: boolean;
  /** Handles des collections Shopify (10 premières). */
  collections: string[];
  /** La fiche a plus de variantes que les 10 lues. */
  moreVariants: boolean;
  /** Tailles de la fiche, normalisées et triées. */
  sizes: string[];
  /** Pas de taille, mais une valeur « taille unique » explicite. */
  oneSize: boolean;
  /** Le champ Taille porte une valeur que la console n'a pas pu lire. */
  sizeUnreadable: boolean;
  variants: CatalogueVariant[];
}

/**
 * Valeurs brutes d'un champ méta : texte simple, liste JSON de textes, ou
 * référence(s) à des metaobjects (`gid://shopify/Metaobject/…`), séparées
 * pour que l'appelant résolve les secondes.
 */
export function parseMetafieldValue(value: string | null | undefined): {
  texts: string[];
  gids: string[];
} {
  const texts: string[] = [];
  const gids: string[] = [];
  if (!value) return { texts, gids };
  let items: unknown[] = [value];
  if (value.trim().startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(value);
      if (Array.isArray(parsed)) items = parsed;
    } catch {
      /* pas du JSON : valeur texte telle quelle */
    }
  }
  for (const item of items) {
    if (typeof item !== "string") continue;
    const v = item.trim();
    if (!v) continue;
    if (v.startsWith("gid://")) gids.push(v);
    else texts.push(v);
  }
  return { texts, gids };
}

const SIZE_OPTION = /taille|size|pointure/i;

/**
 * Taille d'une variante : son option « Taille » si elle en a une qui dit
 * quelque chose, sinon la taille de la fiche. Une fiche à plusieurs tailles
 * et une seule variante (« S/M ») garde ses tailles réunies : la compter
 * dans chaque colonne doublerait le stock.
 */
export function variantSize(
  selected: { name: string; value: string }[],
  product: { sizes: string[]; oneSize: boolean },
): string | null {
  const option = selected.find((o) => SIZE_OPTION.test(o.name));
  if (option) {
    const size = normalizeSize(option.value);
    if (size) return size;
    if (isOneSizeValue(option.value)) return ONE_SIZE_LABEL;
  }
  if (product.sizes.length > 0) return product.sizes.join("/");
  return product.oneSize ? ONE_SIZE_LABEL : null;
}

/** Identifiant numérique d'un GID Shopify (`gid://shopify/Product/123` → `123`). */
export function gidNumber(gid: string): string {
  return gid.slice(gid.lastIndexOf("/") + 1);
}
