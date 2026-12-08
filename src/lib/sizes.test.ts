import { describe, expect, it } from "vitest";
import { compareSizes, isOneSizeValue, isShoeProduct, normalizeSize, resolveSizes } from "@/lib/sizes";

describe("normalizeSize", () => {
  it("ramène les écritures d'une même taille à une seule", () => {
    expect(normalizeSize(" m ")).toBe("M");
    expect(normalizeSize("2XL")).toBe("XXL");
    expect(normalizeSize("38 / 40")).toBe("38/40");
    expect(normalizeSize("Medium")).toBe("M");
  });

  it("traite la taille unique comme « pas de taille »", () => {
    expect(normalizeSize("TU")).toBeNull();
    expect(normalizeSize("Taille unique")).toBeNull();
    expect(normalizeSize("Default Title")).toBeNull();
  });
});

describe("isOneSizeValue", () => {
  it("distingue la taille unique d'une valeur vide", () => {
    expect(isOneSizeValue("TU")).toBe(true);
    expect(isOneSizeValue("taille  unique")).toBe(true);
    expect(isOneSizeValue("One size")).toBe(true);
    expect(isOneSizeValue("")).toBe(false);
    expect(isOneSizeValue("-")).toBe(false);
    expect(isOneSizeValue("Default Title")).toBe(false);
    expect(isOneSizeValue("M")).toBe(false);
  });
});

describe("compareSizes", () => {
  it("lettres dans l'ordre de port, puis nombres, puis le reste", () => {
    expect(["L", "38", "XS", "autre", "M", "36"].sort(compareSizes)).toEqual(["XS", "M", "L", "36", "38", "autre"]);
  });
});

describe("resolveSizes", () => {
  it("le premier champ méta renseigné l'emporte sur l'option de variante", () => {
    const r = resolveSizes({
      metaLists: [[], ["S", "m"], ["XL"]],
      options: [{ name: "Taille", values: ["L"] }],
    });
    expect(r).toEqual({ sizes: ["S", "M"], oneSize: false, source: "meta" });
  });

  it("retombe sur l'option « Taille » à défaut de champ méta", () => {
    const r = resolveSizes({ metaLists: [[], []], options: [{ name: "Size", values: ["38", "36"] }] });
    expect(r).toEqual({ sizes: ["36", "38"], oneSize: false, source: "option" });
  });

  it("ignore les options qui ne sont pas des tailles", () => {
    const r = resolveSizes({ metaLists: [], options: [{ name: "Title", values: ["Default Title"] }] });
    expect(r).toEqual({ sizes: [], oneSize: false, source: null });
  });

  it("signale une taille unique explicite", () => {
    expect(resolveSizes({ metaLists: [["TU"]], options: [] })).toEqual({ sizes: [], oneSize: true, source: null });
  });
});

describe("isShoeProduct", () => {
  it("reconnaît une chaussure par son type ou ses tags", () => {
    expect(isShoeProduct({ productType: "Bottes" })).toBe(true);
    expect(isShoeProduct({ productType: "Top", tags: ["sneakers"] })).toBe(true);
    expect(isShoeProduct({ productType: "Robe mini" })).toBe(false);
  });
});
