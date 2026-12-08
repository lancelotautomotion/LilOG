import { categoryLabel, type StockLine } from "./inventory";

/* ══════════════════════════════════════════════════════════════
   DORMANT.SYS — le stock qui dort, pur et testé

   Définition (celle du radar, inchangée) : une fiche en vente, en ligne
   depuis plus de 30 jours, sans aucune vente sur les 30 derniers jours.

   Pour chaque fiche : ce qu'elle vaudrait vendue (prix affiché), ce
   qu'elle a coûté (si le coût est connu), son âge réel (depuis sa
   création, pas seulement sa mise en ligne), la marge qu'elle porte et
   une action conseillée, déduite de règles fixes. Une quantité non
   suivie reste inconnue : elle n'est pas comptée pour 1.
   ══════════════════════════════════════════════════════════════ */

export const DORMANT_DAYS = 30;
const DAY_MS = 86_400_000;

export interface DormantPiece {
  productId: string;
  handle: string;
  title: string;
  image: string | null;
  category: string;
  categoryLabel: string;
  /** Prix affiché le plus bas de la fiche. */
  price: number | null;
  /** Pièces en stock ; null si la quantité n'est pas suivie. */
  pieces: number | null;
  /** Jours depuis la mise en ligne. */
  onlineDays: number;
  /** Jours depuis la création de la fiche (entrée en stock). */
  stockDays: number;
  commercialValue: number | null;
  /** Valeur au coût d'achat, si toutes les pièces de la fiche ont un coût. */
  costValue: number | null;
  potentialMargin: number | null;
  /** Remise maximale sans vendre à perte (0,4 = −40 %), si le coût est connu. */
  markdownRoom: number | null;
  /** Vues des 30 derniers jours, si la mesure d'audience existe. */
  views: number | null;
  action: string;
}

export interface DormantCategory {
  key: string;
  label: string;
  references: number;
  commercialValue: number;
  costValue: number;
}

export interface DormantStock {
  /** Fiches dormantes, les plus anciennes d'abord. */
  pieces: DormantPiece[];
  references: number;
  /** Pièces en stock connues (quantités suivies). */
  units: number;
  /** Fiches à quantité non suivie, non valorisées. */
  untracked: number;
  commercialValue: number;
  costValue: number;
  /** Fiches dont la valeur au coût est connue. */
  costedReferences: number;
  potentialMargin: number | null;
  byCategory: DormantCategory[];
}

const cents = (n: number) => Math.round(n * 100);

export function dormantAction(p: Pick<DormantPiece, "onlineDays" | "markdownRoom" | "views">): string {
  if (p.onlineDays > 180) return "Plus de 6 mois en ligne : démarque forte, revente en lot ou retrait";
  if (p.views === 0) return "Jamais vue en 30 jours : la remettre en avant (réseaux, page d'accueil)";
  if (p.onlineDays > 90) {
    return p.markdownRoom !== null && p.markdownRoom > 0
      ? `Démarquer : jusqu'à −${Math.floor(p.markdownRoom * 100)} % sans vendre à perte`
      : "Démarquer (coût d'achat inconnu : seuil de perte non connu)";
  }
  return "Revoir photos, titre et prix";
}

export interface DormantOptions {
  now: number;
  /** La fiche (handle) s'est-elle vendue sur les 30 derniers jours ? */
  soldRecently: (handle: string) => boolean;
  /** Vues sur 30 jours par fiche (handle), si la mesure d'audience existe. */
  views?: ReadonlyMap<string, number> | null;
}

/** Stock dormant à partir des lignes de stock (une par variante). */
export function dormantStock(lines: readonly StockLine[], o: DormantOptions): DormantStock {
  const byProduct = new Map<string, StockLine[]>();
  for (const l of lines) {
    if (l.state !== "stock" && l.state !== "untracked") continue;
    if (l.ageDays <= DORMANT_DAYS || o.soldRecently(l.handle)) continue;
    const g = byProduct.get(l.productId);
    if (g) g.push(l);
    else byProduct.set(l.productId, [l]);
  }

  const pieces: DormantPiece[] = [];
  for (const [productId, ls] of byProduct) {
    const first = ls[0];
    const tracked = ls.every((l) => l.state === "stock");
    const units = tracked ? ls.reduce((s, l) => s + (l.quantity ?? 0), 0) : null;
    const prices = ls.map((l) => l.price).filter((p): p is number => p !== null);
    const priced = tracked && ls.every((l) => l.price !== null);
    const costed = tracked && ls.every((l) => l.cost !== null);
    const commercial = priced ? ls.reduce((s, l) => s + cents(l.price as number) * (l.quantity ?? 0), 0) : null;
    const cost = costed ? ls.reduce((s, l) => s + cents(l.cost as number) * (l.quantity ?? 0), 0) : null;
    const margin = commercial !== null && cost !== null ? commercial - cost : null;
    /* Remise possible sur la variante la plus serrée. */
    const rooms = ls
      .filter((l) => l.price !== null && l.price > 0 && l.cost !== null)
      .map((l) => ((l.price as number) - (l.cost as number)) / (l.price as number));
    const markdownRoom = rooms.length === ls.length && rooms.length > 0 ? Math.max(0, Math.min(...rooms)) : null;
    const views = o.views ? (o.views.get(first.handle) ?? 0) : null;
    const onlineDays = first.ageDays;
    pieces.push({
      productId,
      handle: first.handle,
      title: first.title,
      image: first.image,
      category: first.category,
      categoryLabel: categoryLabel(first.category),
      price: prices.length ? Math.min(...prices) : null,
      pieces: units,
      onlineDays,
      stockDays: Math.max(onlineDays, Math.floor((o.now - first.createdAt) / DAY_MS)),
      commercialValue: commercial !== null ? commercial / 100 : null,
      costValue: cost !== null ? cost / 100 : null,
      potentialMargin: margin !== null ? margin / 100 : null,
      markdownRoom,
      views,
      action: dormantAction({ onlineDays, markdownRoom, views }),
    });
  }
  pieces.sort((a, b) => b.onlineDays - a.onlineDays || a.title.localeCompare(b.title, "fr"));

  const cats = new Map<string, DormantCategory>();
  let commercial = 0;
  let cost = 0;
  let marginCents = 0;
  let costedRefs = 0;
  for (const p of pieces) {
    const c = cats.get(p.category) ?? {
      key: p.category,
      label: p.categoryLabel,
      references: 0,
      commercialValue: 0,
      costValue: 0,
    };
    c.references += 1;
    if (p.commercialValue !== null) {
      c.commercialValue += cents(p.commercialValue);
      commercial += cents(p.commercialValue);
    }
    if (p.costValue !== null) {
      c.costValue += cents(p.costValue);
      cost += cents(p.costValue);
      costedRefs += 1;
    }
    if (p.potentialMargin !== null) marginCents += cents(p.potentialMargin);
    cats.set(p.category, c);
  }

  return {
    pieces,
    references: pieces.length,
    units: pieces.reduce((s, p) => s + (p.pieces ?? 0), 0),
    untracked: pieces.filter((p) => p.pieces === null).length,
    commercialValue: commercial / 100,
    costValue: cost / 100,
    costedReferences: costedRefs,
    potentialMargin: costedRefs > 0 ? marginCents / 100 : null,
    byCategory: [...cats.values()]
      .map((c) => ({ ...c, commercialValue: c.commercialValue / 100, costValue: c.costValue / 100 }))
      .sort((a, b) => b.commercialValue - a.commercialValue || a.key.localeCompare(b.key)),
  };
}
