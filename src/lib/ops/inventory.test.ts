import { describe, expect, it } from "vitest";
import { parseMetafieldValue, variantSize, type CatalogueProduct, type CatalogueVariant } from "./catalogue";
import { byCategory, compareSizeKeys, sizesOf, stockLines, summarize, type StockLine } from "./inventory";

const NOW = Date.UTC(2026, 11, 8);
const DAY = 86_400_000;

let seq = 0;
function variant(over: Partial<CatalogueVariant> = {}): CatalogueVariant {
  seq += 1;
  return {
    id: `gid://shopify/ProductVariant/${seq}`,
    title: "Default Title",
    sku: null,
    price: 30,
    quantity: 1,
    tracked: true,
    size: "M",
    cost: null,
    ...over,
  };
}

function product(over: Partial<CatalogueProduct> = {}, variants: CatalogueVariant[] = [variant()]): CatalogueProduct {
  seq += 1;
  return {
    id: `gid://shopify/Product/${seq}`,
    handle: `piece-${seq}`,
    title: `Pièce ${seq}`,
    status: "ACTIVE",
    createdAt: NOW - 40 * DAY,
    publishedAt: NOW - 30 * DAY,
    productType: "T-shirt",
    vendor: "",
    tags: [],
    image: null,
    price: 30,
    totalInventory: 1,
    tracksInventory: true,
    giftCard: false,
    collections: ["tops"],
    moreVariants: false,
    sizes: ["M"],
    oneSize: false,
    sizeUnreadable: false,
    variants,
    ...over,
  };
}

describe("parseMetafieldValue", () => {
  it("sépare textes et références de metaobjects", () => {
    expect(parseMetafieldValue('["gid://shopify/Metaobject/1","gid://shopify/Metaobject/2"]')).toEqual({
      texts: [],
      gids: ["gid://shopify/Metaobject/1", "gid://shopify/Metaobject/2"],
    });
    expect(parseMetafieldValue("gid://shopify/Metaobject/9")).toEqual({
      texts: [],
      gids: ["gid://shopify/Metaobject/9"],
    });
    expect(parseMetafieldValue('["S","M"]')).toEqual({
      texts: ["S", "M"],
      gids: [],
    });
    expect(parseMetafieldValue("38")).toEqual({ texts: ["38"], gids: [] });
  });

  it("tolère une valeur vide ou un faux JSON", () => {
    expect(parseMetafieldValue(null)).toEqual({ texts: [], gids: [] });
    expect(parseMetafieldValue("")).toEqual({ texts: [], gids: [] });
    expect(parseMetafieldValue("[S")).toEqual({ texts: ["[S"], gids: [] });
  });
});

describe("variantSize", () => {
  it("préfère l'option Taille de la variante", () => {
    expect(
      variantSize([{ name: "Taille", value: "s" }], {
        sizes: ["S", "M"],
        oneSize: false,
      }),
    ).toBe("S");
    expect(
      variantSize([{ name: "Pointure", value: "38" }], {
        sizes: [],
        oneSize: false,
      }),
    ).toBe("38");
  });

  it("garde les tailles réunies d'une variante unique", () => {
    expect(
      variantSize([{ name: "Title", value: "Default Title" }], {
        sizes: ["S", "M"],
        oneSize: false,
      }),
    ).toBe("S/M");
  });

  it("distingue la taille unique d'une taille absente", () => {
    expect(variantSize([], { sizes: [], oneSize: true })).toBe("TU");
    expect(
      variantSize([{ name: "Taille", value: "Taille unique" }], {
        sizes: [],
        oneSize: false,
      }),
    ).toBe("TU");
    expect(variantSize([], { sizes: [], oneSize: false })).toBeNull();
  });
});

describe("stockLines", () => {
  it("classe chaque variante : stock, vendue, non suivie, brouillon", () => {
    const lines = stockLines(
      [
        product({}, [variant({ quantity: 2 })]),
        product({}, [variant({ quantity: 0 })]),
        product({}, [variant({ quantity: -1 })]),
        product({ tracksInventory: false }, [variant({ tracked: false, quantity: 0 })]),
        product({ status: "DRAFT" }, [variant({ quantity: 1 })]),
        product({ status: "ARCHIVED" }, [variant({ quantity: 1 })]),
        product({ giftCard: true }, [variant({ tracked: false })]),
      ],
      { now: NOW },
    );
    expect(lines.map((l) => l.state)).toEqual(["stock", "sold", "sold", "untracked", "draft"]);
    expect(lines[3].quantity).toBeNull();
  });

  it("ne suppose jamais un coût : absent reste inconnu, zéro saisi reste zéro", () => {
    const p = product({}, [variant({ cost: 12 })]);
    const [line] = stockLines([p], { now: NOW, costOf: () => null });
    expect(line.cost).toBeNull();
    const [free] = stockLines([p], { now: NOW, costOf: () => 0 });
    expect(free.cost).toBe(0);
    const [bad] = stockLines([p], { now: NOW, costOf: () => -1 });
    expect(bad.cost).toBeNull();
    const [line2] = stockLines([p], { now: NOW, costOf: () => 8.5 });
    expect(line2.cost).toBe(8.5);
    /* Le coût Shopify n'est pas une source : seul costOf compte. */
    const [line3] = stockLines([p], { now: NOW });
    expect(line3.cost).toBeNull();
  });

  it("range la pièce dans le rayon du site et date son âge depuis la mise en ligne", () => {
    const [knit] = stockLines([product({ productType: "Pull", collections: ["tops"] })], { now: NOW });
    expect(knit.category).toBe("knitwear");
    expect(knit.ageDays).toBe(30);
    const [loose] = stockLines([product({ productType: "Objet", collections: [] })], { now: NOW });
    expect(loose.category).toBe("none");
    const [draft] = stockLines([product({ status: "DRAFT" })], { now: NOW });
    expect(draft.ageDays).toBe(40);
  });

  it("n'affiche le titre de variante que pour une fiche à plusieurs variantes", () => {
    const multi = product({}, [variant({ title: "S" }), variant({ title: "M" })]);
    expect(stockLines([multi], { now: NOW }).map((l) => l.variant)).toEqual(["S", "M"]);
    expect(stockLines([product()], { now: NOW })[0].variant).toBeNull();
  });
});

function line(over: Partial<StockLine>): StockLine {
  seq += 1;
  return {
    productId: String(seq),
    variantId: String(seq),
    handle: `h${seq}`,
    title: "t",
    variant: null,
    sku: null,
    image: null,
    category: "tops",
    productType: "T-shirt",
    size: "M",
    state: "stock",
    quantity: 1,
    price: 30,
    cost: null,
    ageDays: 10,
    createdAt: NOW,
    ...over,
  };
}

describe("summarize", () => {
  it("valorise au prix de vente et au coût, sans inventer de coût manquant", () => {
    const s = summarize([
      line({ quantity: 2, price: 25, cost: 10 }),
      line({ quantity: 1, price: 40, cost: null }),
      line({ quantity: 1, price: 19.99, cost: 5.5 }),
    ]);
    expect(s.pieces).toBe(4);
    expect(s.references).toBe(3);
    expect(s.commercialValue).toBe(109.99);
    expect(s.acquisitionValue).toBe(25.5);
    expect(s.costedPieces).toBe(3);
    expect(s.missingCostPieces).toBe(1);
    expect(s.missingCostReferences).toBe(1);
    expect(s.missingCostValue).toBe(40);
    expect(s.costCoverage).toBeCloseTo(0.75);
    /* (25−10)×2 + (19.99−5.5) = 44.49, sur 69.99 de prix couverts. */
    expect(s.potentialMargin).toBe(44.49);
    expect(s.potentialMarginRate).toBeCloseTo(44.49 / 69.99);
  });

  it("ne donne aucune marge quand aucun coût n'est connu", () => {
    const s = summarize([line({ price: 30 }), line({ price: 50 })]);
    expect(s.acquisitionValue).toBe(0);
    expect(s.potentialMargin).toBeNull();
    expect(s.potentialMarginRate).toBeNull();
    expect(s.costCoverage).toBe(0);
  });

  it("compte à part brouillons, non suivies et vendues", () => {
    const s = summarize([
      line({ state: "draft", quantity: 1 }),
      line({ state: "untracked", quantity: null }),
      line({ state: "sold", quantity: 0 }),
      line({ productId: "multi", state: "sold", quantity: 0 }),
      line({ productId: "multi", state: "stock", quantity: 1 }),
    ]);
    expect(s.pieces).toBe(1);
    expect(s.draftReferences).toBe(1);
    expect(s.draftPieces).toBe(1);
    expect(s.untrackedReferences).toBe(1);
    /* « multi » a encore une variante en stock : pas vendue. */
    expect(s.soldReferences).toBe(1);
  });

  it("donne le même total quel que soit l'ordre des lignes", () => {
    const ls = [0.1, 0.2, 0.3, 19.99, 4.45].map((price) => line({ price }));
    expect(summarize(ls).commercialValue).toBe(summarize([...ls].reverse()).commercialValue);
    expect(summarize(ls).commercialValue).toBe(25.04);
  });

  it("compte les pièces sans taille", () => {
    expect(summarize([line({ size: null, quantity: 2 }), line({})]).sizeMissingPieces).toBe(2);
  });
});

describe("tailles et rayons", () => {
  it("ordonne les tailles : lettres, nombres, TU, inconnue", () => {
    const keys = ["?", "TU", "38", "M", "XS", "S/M", "36", "XL"];
    expect([...keys].sort(compareSizeKeys)).toEqual(["XS", "S/M", "M", "XL", "36", "38", "TU", "?"]);
  });

  it("répartit les pièces en stock par taille", () => {
    const cells = sizesOf([
      line({ size: "S", quantity: 2 }),
      line({ size: "XS" }),
      line({ size: null }),
      line({ size: "S", state: "sold", quantity: 0 }),
      line({ size: "M", state: "draft" }),
    ]);
    expect(cells).toEqual([
      { size: "XS", pieces: 1 },
      { size: "S", pieces: 2 },
      { size: "?", pieces: 1 },
    ]);
  });

  it("suit l'ordre des rayons du site, sans rayon en dernier", () => {
    const cats = byCategory([
      line({ category: "none" }),
      line({ category: "shoes", size: "38" }),
      line({ category: "tops" }),
    ]);
    expect(cats.map((c) => c.key)).toEqual(["tops", "shoes", "none"]);
    expect(cats[0].label).toBe("Tops");
    expect(cats[2].label).toBe("Sans rayon");
  });
});
