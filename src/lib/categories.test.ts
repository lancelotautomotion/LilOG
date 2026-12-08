import { describe, expect, it } from "vitest";
import { categoryForProduct, normType } from "@/lib/categories";

const handle = (collections: string[], type: string) => categoryForProduct(collections, type)?.handle ?? null;

describe("categoryForProduct (rayons du site)", () => {
  it("range une pièce dans le rayon de sa collection", () => {
    expect(handle(["robes"], "Robe mini")).toBe("robes");
    expect(handle(["jeans"], "Jean slim")).toBe("pantalons");
  });

  it("un pull rejoint Pulls & Cardigans où qu'il soit rangé", () => {
    expect(handle(["tops"], "Pull")).toBe("pulls-et-cardigans");
    expect(handle([], "Cardigan")).toBe("pulls-et-cardigans");
  });

  it("une écharpe rejoint les Accessoires", () => {
    expect(handle(["tops"], "Écharpe")).toBe("accessoires");
  });

  it("sans collection reconnue ni type rattaché : aucun rayon", () => {
    expect(handle([], "Robe mini")).toBeNull();
    expect(handle(["inconnue"], "")).toBeNull();
  });
});

describe("normType", () => {
  it("minuscules, sans accents, tirets", () => {
    expect(normType("Col roulé")).toBe("col-roule");
  });
});
