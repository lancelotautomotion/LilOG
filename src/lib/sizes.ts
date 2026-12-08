// Size vocabulary shared by the Shopify mapper (server) and the Virtual
// Closet UI (client) : kept out of the shopify/ folder so importing it from a
// client component doesn't drag the Storefront client into the bundle.

// Values that mean "fits everyone" : treated as *no* size so the piece stays
// visible whatever the shopper picked at the gate.
const ONE_SIZE = new Set([
  "TU", "U", "UNI", "UNIQUE", "TAILLE UNIQUE", "ONE SIZE", "OS", "ONESIZE", "DEFAULT TITLE", "-", "",
]);

const WORD_SIZES: Record<string, string> = {
  "EXTRA SMALL": "XS",
  "SMALL": "S",
  "MEDIUM": "M",
  "LARGE": "L",
  "EXTRA LARGE": "XL",
  "PETIT": "S",
  "MOYEN": "M",
  "GRAND": "L",
};

/** Canonical size label, or `null` when the value carries no size information. */
export function normalizeSize(raw: string): string | null {
  const upper = raw
    .trim()
    .toUpperCase()
    .replace(/\s+/g, " ")
    // "38 / 40" and "38/40" are the same combined size, one chip, not two.
    .replace(/\s*([/-])\s*/g, "$1");
  if (ONE_SIZE.has(upper)) return null;
  /* « 2XL » = « XXL », « 3XL » = « XXXL » : deux écritures de la même taille
     ne doivent pas faire deux pastilles dans le filtre. */
  const multiX = upper.match(/^([2-4])XL$/);
  const mapped = multiX ? `${"X".repeat(Number(multiX[1]))}L` : (WORD_SIZES[upper] ?? upper);
  return ONE_SIZE.has(mapped) ? null : mapped;
}

/** Écritures qui disent « pas de taille du tout » plutôt que « taille unique ». */
const NO_VALUE = new Set(["", "-", "DEFAULT TITLE"]);

/**
 * La valeur dit-elle explicitement « taille unique » (« TU », « Taille
 * unique », « One size »…) ? À distinguer d'une taille absente : une pièce
 * en taille unique n'a pas de taille à renseigner, une pièce sans valeur si.
 */
export function isOneSizeValue(raw: string): boolean {
  const upper = raw.trim().toUpperCase().replace(/\s+/g, " ");
  return ONE_SIZE.has(upper) && !NO_VALUE.has(upper);
}

export interface SizeSources {
  /** Valeurs lisibles des champs méta Taille, dans l'ordre de priorité. */
  metaLists: string[][];
  /** Options de variante (nom et valeurs). */
  options: { name: string; values: string[] }[];
}

export interface ResolvedSizes {
  /** Tailles normalisées, triées dans l'ordre de port. */
  sizes: string[];
  /** Aucune taille, mais une valeur « taille unique » explicite. */
  oneSize: boolean;
  /** D'où vient la taille retenue. */
  source: "meta" | "option" | null;
}

/**
 * Tailles d'une fiche : le premier champ méta Taille qui porte une valeur
 * l'emporte, l'option de variante « Taille » / « Size » ne sert qu'à défaut.
 * Même règle pour la vitrine (filtres du catalogue) et pour la console de
 * pilotage (inventaire par taille) : une pièce ne doit pas changer de taille
 * d'un écran à l'autre.
 */
export function resolveSizes({ metaLists, options }: SizeSources): ResolvedSizes {
  let oneSize = false;
  const fromMeta = new Set<string>();
  for (const list of metaLists) {
    for (const raw of list) {
      const size = normalizeSize(raw);
      if (size) fromMeta.add(size);
      else if (isOneSizeValue(raw)) oneSize = true;
    }
    if (fromMeta.size > 0) break;
  }
  if (fromMeta.size > 0) return { sizes: [...fromMeta].sort(compareSizes), oneSize: false, source: "meta" };

  const sizeOption = options.find((o) => /taille|size/i.test(o.name));
  const seen = new Set<string>();
  for (const value of sizeOption?.values ?? []) {
    const size = normalizeSize(value);
    if (size) seen.add(size);
    else if (isOneSizeValue(value)) oneSize = true;
  }
  if (seen.size > 0) return { sizes: [...seen].sort(compareSizes), oneSize: false, source: "option" };
  return { sizes: [], oneSize, source: null };
}

const LETTER_SIZES = new Set(["XXXS", "XXS", "XS", "S", "M", "L", "XL", "XXL", "XXXL", "XXXXL"]);

/**
 * Does this value actually look like a size?
 *
 * Shopify options aren't named consistently, a shop may file the brand, the
 * era or the condition as a variant option. Without this guard the closet
 * offered "BLANCHEPORTE" and "PHILDAR" as morphologies. Only applied to
 * options we *couldn't* identify by name; an option explicitly called
 * "Taille" is trusted whatever the merchant typed in it.
 */
export function looksLikeSize(value: string): boolean {
  const v = value.trim().toUpperCase();
  if (LETTER_SIZES.has(v)) return true;
  if (/^\d{1,2}$/.test(v)) {
    const n = Number(v);
    return n >= 24 && n <= 60; // tailles FR vêtement + pointures
  }
  if (/^\d{2}\s?[/-]\s?\d{2}$/.test(v)) return true;   // 38/40
  if (/^T\.?\s?\d{1,2}$/.test(v)) return true;         // T2, T.38
  if (/^(EU|FR|UK|US|IT)\s?\d{1,2}$/.test(v)) return true;
  return false;
}

/**
 * Size hidden in a product tag: `taille-m`, `Taille 38`, `T38`, `size-L`,
 * or a bare letter size. Numerics need an explicit prefix: a lone `40` tag is
 * as likely to be a decade as a size.
 */
export function sizeFromTag(tag: string): string | null {
  const t = tag.trim().toUpperCase().replace(/\s+/g, " ");
  const prefixed = t.match(/^(?:TAILLE|SIZE|POINTURE|T)[\s._-]*(.+)$/);
  if (prefixed) {
    const value = prefixed[1].trim();
    return looksLikeSize(value) ? normalizeSize(value) : null;
  }
  return LETTER_SIZES.has(t) ? t : null;
}

/** Shown in the gate when the catalogue carries no size data of its own. */
export const STANDARD_SIZES = ["XS", "S", "M", "L", "XL"];

/** Same idea for footwear : EU sizes, the range Lil'OG actually stocks. */
export const STANDARD_SHOE_SIZES = ["35", "36", "37", "38", "39", "40", "41", "42"];

/**
 * Correspondance lettre ↔ taille FR (femme). Le catalogue mélange les deux
 * barèmes, un haut est étiqueté « S », une jupe « 36 », et deux pièces de
 * la même taille ne se ressemblent donc pas du tout, chaîne pour chaîne.
 * Sert à rapprocher un haut d'un bas dans la même taille.
 */
const LETTER_TO_FR: Record<string, string> = {
  XXS: "32",
  XS: "34",
  S: "36",
  M: "38",
  L: "40",
  XL: "42",
  XXL: "44",
  XXXL: "46",
};

const FR_TO_LETTER: Record<string, string> = Object.fromEntries(
  Object.entries(LETTER_TO_FR).map(([letter, fr]) => [fr, letter]),
);

/**
 * Toutes les écritures d'une même taille : « S » donne `["S", "36"]`, « 38 »
 * donne `["38", "M"]`, et une taille combinée « 38/40 » se déplie en ses deux
 * tailles. Deux pièces sont de la même taille dès que ces listes se croisent.
 *
 * ⚠ Barème vêtement uniquement. Les pointures partagent les mêmes nombres
 * (38 se porte au pied comme à la taille) : ne pas s'en servir pour comparer
 * une chaussure à un vêtement.
 */
export function sizeEquivalents(raw: string): string[] {
  const canonical = normalizeSize(raw);
  if (!canonical) return [];
  const out = new Set<string>();
  for (const part of canonical.split(/[/-]/)) {
    const value = part.trim();
    if (!value) continue;
    out.add(value);
    /* « T.38 », « T 38 » et « FR 38 » désignent le 38. On ne touche pas aux
       préfixes UK / US / IT, qui sont eux d'autres barèmes. */
    const bare = value.replace(/^(?:T\.?|FR)\s*(?=\d)/, "");
    if (bare !== value) out.add(bare);
    for (const v of [value, bare]) {
      const fr = LETTER_TO_FR[v];
      if (fr) out.add(fr);
      const letter = FR_TO_LETTER[v];
      if (letter) out.add(letter);
    }
  }
  return [...out];
}

const SIZE_RANK = ["XXS", "XS", "S", "M", "L", "XL", "XXL", "XXXL"];

/** Letter sizes first (in wearing order), then numeric, then everything else. */
export function compareSizes(a: string, b: string): number {
  const ra = SIZE_RANK.indexOf(a);
  const rb = SIZE_RANK.indexOf(b);
  if (ra !== -1 || rb !== -1) {
    if (ra === -1) return 1;
    if (rb === -1) return -1;
    return ra - rb;
  }
  const na = Number(a);
  const nb = Number(b);
  const aNum = a !== "" && !Number.isNaN(na);
  const bNum = b !== "" && !Number.isNaN(nb);
  if (aNum && bNum) return na - nb;
  if (aNum) return -1;
  if (bNum) return 1;
  return a.localeCompare(b);
}

/* ── Tailles et pointures ───────────────────────────────────────────────
   Le filtre mélangeait « XL », « 2XL » et « 37 / 39 / 40 / 41 » dans une
   seule rangée. Les pointures et les tailles de vêtement partagent les
   mêmes nombres (un 38 se porte au pied comme à la taille) : seul le type
   de la pièce permet de les distinguer. */
const SHOE_WORDS =
  /chaussure|basket|sneaker|botte|bottine|boots?\b|mule|sandale|escarpin|talon|ballerine|derby|mocassin|loafer|tong|claquette|espadrille|compens/i;

/** Cette pièce est-elle une chaussure ? Lue sur le type Shopify, puis les tags. */
export function isShoeProduct(p: { productType?: string; tags?: string[] }): boolean {
  if (p.productType && SHOE_WORDS.test(p.productType)) return true;
  return (p.tags ?? []).some((t) => SHOE_WORDS.test(t));
}

/** Préfixe des clés de pointure : « P:38 » ne se confond jamais avec la taille 38. */
const SHOE_KEY = "P:";

/** Clé de filtre d'une taille de cette pièce (pointure préfixée si chaussure). */
export function sizeFilterKey(p: { productType?: string; tags?: string[] }, size: string): string {
  return isShoeProduct(p) ? `${SHOE_KEY}${size}` : size;
}

export function isShoeKey(key: string): boolean {
  return key.startsWith(SHOE_KEY);
}

/** Libellé affiché d'une clé de filtre. */
export function sizeKeyLabel(key: string): string {
  return isShoeKey(key) ? key.slice(SHOE_KEY.length) : key;
}
