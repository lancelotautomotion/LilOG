import { describe, expect, it } from "vitest";
import { dormantAction, dormantStock } from "./dormant";
import type { StockLine } from "./inventory";

const NOW = Date.UTC(2026, 11, 8);
const DAY = 86_400_000;

let seq = 0;
function line(over: Partial<StockLine> = {}): StockLine {
  seq += 1;
  return {
    productId: String(100 + seq),
    variantId: String(500 + seq),
    handle: `piece-${seq}`,
    title: `Pièce ${seq}`,
    variant: null,
    sku: null,
    image: null,
    category: "tops",
    productType: "T-shirt",
    size: "M",
    state: "stock",
    quantity: 1,
    price: 40,
    cost: null,
    ageDays: 45,
    createdAt: NOW - 50 * DAY,
    ...over,
  };
}

const never = () => false;

describe("dormantStock", () => {
  it("garde la définition du radar : en ligne depuis plus de 30 j, sans vente sur 30 j", () => {
    const young = line({ ageDays: 30 });
    const sold = line();
    const sleeping = line();
    const out = line({ state: "sold", quantity: 0 });
    const draft = line({ state: "draft" });
    const d = dormantStock([young, sold, sleeping, out, draft], {
      now: NOW,
      soldRecently: (h) => h === sold.handle,
    });
    expect(d.pieces.map((p) => p.handle)).toEqual([sleeping.handle]);
  });

  it("valorise au prix et au coût, et calcule la marge de démarque", () => {
    const a = line({ price: 40, cost: 10, ageDays: 120 });
    const b = line({ price: 25, cost: null, ageDays: 60 });
    const d = dormantStock([a, b], { now: NOW, soldRecently: never });
    expect(d).toMatchObject({ references: 2, units: 2, commercialValue: 65, costValue: 10, costedReferences: 1 });
    expect(d.potentialMargin).toBe(30);
    const [first, second] = d.pieces;
    expect(first).toMatchObject({ handle: a.handle, markdownRoom: 0.75, potentialMargin: 30, stockDays: 120 });
    expect(first.action).toBe("Démarquer : jusqu'à −75 % sans vendre à perte");
    expect(second).toMatchObject({ costValue: null, markdownRoom: null, stockDays: 60 });
  });

  it("l'âge réel part de la création de la fiche quand elle précède la mise en ligne", () => {
    const d = dormantStock([line({ ageDays: 40, createdAt: NOW - 70 * DAY })], { now: NOW, soldRecently: never });
    expect(d.pieces[0]).toMatchObject({ onlineDays: 40, stockDays: 70 });
  });

  it("une quantité non suivie n'est pas comptée pour 1", () => {
    const d = dormantStock([line({ state: "untracked", quantity: null })], { now: NOW, soldRecently: never });
    expect(d).toMatchObject({ references: 1, units: 0, untracked: 1, commercialValue: 0 });
    expect(d.pieces[0].commercialValue).toBeNull();
  });

  it("regroupe les variantes d'une fiche et répartit par rayon", () => {
    const s = line({ productId: "900", handle: "robe", price: 30, cost: 12 });
    const m = line({ productId: "900", handle: "robe", price: 30, cost: 9, quantity: 2 });
    const jupe = line({ category: "jupes", price: 20 });
    const d = dormantStock([s, m, jupe], { now: NOW, soldRecently: never });
    expect(d.references).toBe(2);
    const robe = d.pieces.find((p) => p.productId === "900");
    expect(robe).toMatchObject({ pieces: 3, commercialValue: 90, costValue: 30, markdownRoom: 0.6 });
    expect(d.byCategory.map((c) => [c.key, c.references, c.commercialValue])).toEqual([
      ["tops", 1, 90],
      ["jupes", 1, 20],
    ]);
  });
});

describe("dormantAction", () => {
  it("applique des règles fixes, de la plus forte à la plus douce", () => {
    expect(dormantAction({ onlineDays: 200, markdownRoom: 0.5, views: 3 })).toMatch(/^Plus de 6 mois/);
    expect(dormantAction({ onlineDays: 40, markdownRoom: null, views: 0 })).toMatch(/^Jamais vue/);
    expect(dormantAction({ onlineDays: 100, markdownRoom: null, views: null })).toMatch(/coût d'achat inconnu/);
    expect(dormantAction({ onlineDays: 40, markdownRoom: 0.3, views: 12 })).toBe("Revoir photos, titre et prix");
  });
});
