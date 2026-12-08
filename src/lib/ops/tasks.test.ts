import { describe, expect, it } from "vitest";
import type { CatalogueProduct, CatalogueVariant } from "./catalogue";
import { detectIssues, reconcile, validateManualTask, type DetectOptions, type Issue } from "./tasks";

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
    image: "https://cdn.shopify.com/x.jpg",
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

const costs = (map: Record<string, number>): DetectOptions => ({
  now: NOW,
  costOf: (id) => map[id] ?? null,
  costsKnown: true,
  sizesKnown: true,
});
const rules = (issues: Issue[]) => issues.map((i) => i.rule);
const vid = (p: CatalogueProduct, i = 0) => p.variants[i].id.split("/").pop() as string;

describe("detectIssues", () => {
  it("une fiche complète ne donne aucune tâche", () => {
    const p = product();
    expect(detectIssues([p], costs({ [vid(p)]: 10 }))).toEqual([]);
  });

  it("signale le coût manquant, une tâche par variante, avec une clé stable", () => {
    const p = product({}, [variant({ title: "S" }), variant({ title: "M" })]);
    const issues = detectIssues([p], costs({ [vid(p, 0)]: 10 }));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ rule: "missing_cost", key: `missing_cost:${vid(p, 1)}`, variant: "M" });
    expect(detectIssues([p], costs({ [vid(p, 0)]: 10 }))[0].key).toBe(issues[0].key);
  });

  it("ne dit rien des coûts quand le registre n'a pas pu être lu", () => {
    const p = product();
    expect(detectIssues([p], { ...costs({}), costsKnown: false })).toEqual([]);
  });

  it("un coût saisi à 0 (pièce offerte) n'est pas un coût manquant", () => {
    const p = product();
    expect(detectIssues([p], costs({ [vid(p)]: 0 }))).toEqual([]);
  });

  it("repère un prix au niveau du coût ou en dessous, en priorité 1", () => {
    const p = product({}, [variant({ price: 20 })]);
    const [issue] = detectIssues([p], costs({ [vid(p)]: 25 }));
    expect(issue).toMatchObject({
      rule: "price_below_cost",
      priority: 1,
      cost: 25,
      detail: "prix 20,00 € ≤ coût 25,00 €",
    });
  });

  it("pièce vendue : seulement son coût, en priorité basse", () => {
    const p = product({ image: null, collections: [], productType: "" }, [variant({ quantity: 0, size: null })]);
    const issues = detectIssues([p], costs({}));
    expect(rules(issues)).toEqual(["missing_cost"]);
    expect(issues[0].priority).toBe(3);
  });

  it("contrôle la fiche en rayon : rayon, taille, photo, suivi du stock, prix", () => {
    const p = product({ image: null, collections: [], productType: "Objet" }, [
      variant({ size: null, tracked: false, quantity: null, price: null }),
    ]);
    const issues = detectIssues([p], costs({ [vid(p)]: 5 }));
    expect(rules(issues).sort()).toEqual(
      ["missing_category", "missing_image", "missing_price", "missing_size", "untracked"].sort(),
    );
    expect(issues.find((i) => i.rule === "missing_category")?.detail).toBe("type « Objet » sans rayon");
    /* Urgences d'abord. */
    expect(issues.slice(0, 2).every((i) => i.priority === 1)).toBe(true);
  });

  it("la taille unique explicite est une taille ; une taille illisible ne fait pas de tâche", () => {
    const tu = product({}, [variant({ size: "TU" })]);
    const unreadable = product({ sizeUnreadable: true }, [variant({ size: null })]);
    const opts = costs({ [vid(tu)]: 1, [vid(unreadable)]: 1 });
    expect(detectIssues([tu, unreadable], opts)).toEqual([]);
    const blind = product({}, [variant({ size: null })]);
    expect(detectIssues([blind], { ...costs({ [vid(blind)]: 1 }), sizesKnown: false })).toEqual([]);
  });

  it("brouillon : pas de contrôle de prix ni de photo, mais relancé après 14 jours", () => {
    const fresh = product({ status: "DRAFT", image: null, createdAt: NOW - 3 * DAY }, [variant({ price: null })]);
    const old = product({ status: "DRAFT", createdAt: NOW - 20 * DAY });
    const issues = detectIssues([fresh, old], costs({ [vid(fresh)]: 1, [vid(old)]: 1 }));
    expect(issues.map((i) => [i.rule, i.productId])).toEqual([["stale_draft", old.id.split("/").pop()]]);
    expect(issues[0].detail).toBe("créé il y a 20 jours");
  });

  it("ignore cartes cadeaux et fiches archivées", () => {
    const gift = product({ giftCard: true, image: null });
    const archived = product({ status: "ARCHIVED", image: null });
    expect(detectIssues([gift, archived], costs({}))).toEqual([]);
  });
});

describe("reconcile", () => {
  const issue = (key: string) => ({ key }) as Issue;

  it("crée, rouvre et ferme sans jamais dupliquer", () => {
    const k = (s: string) => `missing_cost:${s}`;
    const plan = reconcile(
      [
        { key: k("a"), status: "open" },
        { key: k("b"), status: "done" },
        { key: k("c"), status: "open" },
        { key: k("d"), status: "dismissed" },
        { key: k("e"), status: "dismissed" },
      ],
      [issue(k("a")), issue(k("b")), issue(k("d")), issue(k("new"))],
    );
    expect(plan.create.map((i) => i.key)).toEqual([k("new")]);
    expect(plan.reopen).toEqual([k("b")]);
    expect(plan.resolve).toEqual([k("c")]);
  });

  it("une règle non vérifiée ne ferme pas ses tâches", () => {
    const records = [
      { key: "missing_cost:1", status: "open" as const },
      { key: "missing_size:p2", status: "open" as const },
    ];
    expect(reconcile(records, [], new Set(["missing_size"])).resolve).toEqual(["missing_size:p2"]);
    expect(reconcile(records, [], new Set()).resolve).toEqual([]);
  });

  it("un second passage sur le même état n'écrit rien", () => {
    const issues = [issue("a"), issue("b")];
    const first = reconcile([], issues);
    const records = first.create.map((i) => ({ key: i.key, status: "open" as const }));
    expect(reconcile(records, issues)).toEqual({ create: [], reopen: [], resolve: [] });
  });
});

describe("validateManualTask", () => {
  it("nettoie et borne la saisie", () => {
    expect(validateManualTask({ title: "  Shooting photo\u0007 ", priority: 1, dueOn: "2026-12-20" })).toEqual({
      task: { title: "Shooting photo", detail: null, priority: 1, dueOn: "2026-12-20" },
    });
    expect(validateManualTask({ title: "x", priority: 9 })).toEqual({
      task: { title: "x", detail: null, priority: 2, dueOn: null },
    });
  });

  it("refuse une tâche vide ou une date fantaisiste", () => {
    expect(validateManualTask({ title: "   " })).toEqual({ error: "Décrire la tâche en quelques mots." });
    expect(validateManualTask({ title: "x", dueOn: "20/12/2026" })).toEqual({ error: "Échéance invalide." });
  });
});
