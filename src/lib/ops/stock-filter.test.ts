import { describe, expect, it } from "vitest";
import type { StockLine } from "./inventory";
import {
  DEFAULT_FILTER,
  listLines,
  matchesQuery,
  parseStockFilter,
  scopeLines,
  sortLines,
  stockFilterQuery,
} from "./stock-filter";

function line(over: Partial<StockLine>): StockLine {
  return {
    productId: "1",
    variantId: "1",
    handle: "h",
    title: "Jean Levi's 501",
    variant: null,
    sku: "LV-501",
    image: null,
    category: "trousers",
    productType: "Jean",
    size: "38",
    state: "stock",
    quantity: 1,
    price: 45,
    cost: null,
    ageDays: 10,
    createdAt: 0,
    ...over,
  };
}

describe("parseStockFilter", () => {
  it("lit un filtre valide et le réécrit à l'identique", () => {
    const f = parseStockFilter({
      cat: "tops",
      size: "s",
      state: "draft",
      q: " levis ",
      sort: "old",
      cost: "missing",
    });
    expect(f).toEqual({
      cat: "tops",
      size: "S",
      state: "draft",
      q: "levis",
      sort: "old",
      cost: "missing",
    });
    expect(parseStockFilter(Object.fromEntries(new URLSearchParams(stockFilterQuery(f))))).toEqual(f);
  });

  it("ignore les valeurs inconnues", () => {
    expect(
      parseStockFilter({
        cat: "nope",
        size: "<script>",
        state: "x",
        sort: "y",
      }),
    ).toEqual(DEFAULT_FILTER);
    expect(stockFilterQuery(DEFAULT_FILTER)).toBe("");
  });

  it("accepte la taille inconnue", () => {
    expect(parseStockFilter({ size: "?" }).size).toBe("?");
  });
});

describe("recherche et tri", () => {
  it("cherche sans accents ni casse, tous les mots requis", () => {
    expect(matchesQuery(line({}), "levi 501")).toBe(true);
    expect(matchesQuery(line({ title: "Robe brodée" }), "BRODEE")).toBe(true);
    expect(matchesQuery(line({}), "levi robe")).toBe(false);
    expect(matchesQuery(line({}), "lv-501")).toBe(true);
  });

  it("borne par rayon et taille, la taille inconnue comprise", () => {
    const ls = [line({ size: null }), line({ size: "38" }), line({ category: "tops", size: "38" })];
    expect(scopeLines(ls, { cat: "trousers", size: "?", q: "" })).toHaveLength(1);
    expect(scopeLines(ls, { cat: null, size: "38", q: "" })).toHaveLength(2);
  });

  it("trie de façon stable", () => {
    const ls = [line({ title: "b", ageDays: 5, price: 10 }), line({ title: "a", ageDays: 50, price: null })];
    expect(sortLines(ls, "new").map((l) => l.title)).toEqual(["b", "a"]);
    expect(sortLines(ls, "old").map((l) => l.title)).toEqual(["a", "b"]);
    expect(sortLines(ls, "price-desc").map((l) => l.title)).toEqual(["b", "a"]);
  });
});

describe("liste détaillée", () => {
  it("filtre par disponibilité et coût manquant", () => {
    const ls = [line({ cost: 5 }), line({}), line({ state: "sold", quantity: 0 })];
    expect(listLines(ls, { state: "stock", cost: "missing" })).toHaveLength(1);
    expect(listLines(ls, { state: "all", cost: "missing" })).toHaveLength(2);
    expect(listLines(ls, { state: "stock", cost: "all" })).toHaveLength(2);
  });
});
