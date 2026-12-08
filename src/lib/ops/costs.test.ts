import { describe, expect, it } from "vitest";
import { MAX_ENTRIES, parseCostInput, validateCostEntries } from "./costs";

describe("parseCostInput", () => {
  it("lit les écritures françaises et anglaises d'un montant", () => {
    expect(parseCostInput("12")).toBe(1200);
    expect(parseCostInput("12,5")).toBe(1250);
    expect(parseCostInput(" 12.50 € ")).toBe(1250);
    expect(parseCostInput("0,07")).toBe(7);
    expect(parseCostInput(8.5)).toBe(850);
  });

  it("garde zéro quand il est tapé, refuse le vide et l'illisible", () => {
    expect(parseCostInput("0")).toBe(0);
    expect(parseCostInput("")).toBeNull();
    expect(parseCostInput("   ")).toBeNull();
    expect(parseCostInput(null)).toBeNull();
    expect(parseCostInput("-3")).toBeNull();
    expect(parseCostInput("12,345")).toBeNull();
    expect(parseCostInput("1e3")).toBeNull();
    expect(parseCostInput(Number.NaN)).toBeNull();
    expect(parseCostInput(0.001)).toBeNull();
  });

  it("refuse un montant aberrant", () => {
    expect(parseCostInput("10000")).toBe(1_000_000);
    expect(parseCostInput("10000,01")).toBeNull();
  });
});

describe("validateCostEntries", () => {
  it("revérifie chaque champ et garde la dernière valeur d'une variante", () => {
    const { entries, rejected } = validateCostEntries([
      { variantId: "11", productId: "1", cost: "10" },
      { variantId: "11", productId: "1", cost: "12,5", reason: "correction", note: "  facture\u0007 " },
      { variantId: "abc", productId: "1", cost: "3" },
      { variantId: "12", productId: "1", cost: "" },
      { variantId: "13", productId: "1", cost: "4", reason: "drop table" },
    ]);
    expect(entries).toEqual([
      { variantId: "11", productId: "1", cents: 1250, reason: "correction", note: "facture" },
      { variantId: "13", productId: "1", cents: 400, reason: "saisie", note: null },
    ]);
    expect(rejected.map((r) => r.index)).toEqual([2, 3]);
  });

  it("refuse un envoi qui n'est pas une liste ou trop long", () => {
    expect(validateCostEntries({}).entries).toEqual([]);
    const many = Array.from({ length: MAX_ENTRIES + 1 }, (_, i) => ({
      variantId: String(i + 1),
      productId: "1",
      cost: "1",
    }));
    expect(validateCostEntries(many).entries).toEqual([]);
  });
});
