import { describe, expect, it } from "vitest";
import { buildTimeline, costAt, currentCost, type CostEvent } from "./cost-timeline";
import { regimeAt, untax, type FiscalPeriod } from "./fiscal";
import {
  marginByOrder,
  saleLines,
  salesByCategory,
  stockAging,
  summarizeSales,
  type OrderInput,
  type SaleContext,
} from "./finance";
import { allocateLot, validateLot } from "./lots";
import type { StockLine } from "./inventory";

const T = (iso: string) => Date.parse(iso);

describe("chronologie des coûts", () => {
  const ev = (seq: number, cents: number, reason: CostEvent["reason"], iso: string): CostEvent => ({
    seq,
    cents,
    reason,
    recordedAt: T(iso),
  });

  it("la première saisie vaut aussi pour le passé, signalée", () => {
    const tl = buildTimeline([ev(1, 1000, "saisie", "2026-03-10T10:00:00Z")]);
    expect(costAt(tl, T("2026-03-01T00:00:00Z"))).toEqual({ cents: 1000, backfilled: true });
    expect(costAt(tl, T("2026-03-11T00:00:00Z"))).toEqual({ cents: 1000, backfilled: false });
  });

  it("une correction remplace la période en cours, passé compris", () => {
    const tl = buildTimeline([
      ev(1, 12000, "saisie", "2026-03-10T10:00:00Z"),
      ev(2, 1200, "correction", "2026-03-12T10:00:00Z"),
    ]);
    expect(costAt(tl, T("2026-03-11T00:00:00Z"))?.cents).toBe(1200);
    expect(currentCost(tl)).toBe(1200);
  });

  it("un nouveau coût ne vaut qu'à partir de sa date", () => {
    const tl = buildTimeline([
      ev(1, 1000, "saisie", "2026-03-10T10:00:00Z"),
      ev(2, 1500, "saisie", "2026-04-01T10:00:00Z"),
      ev(3, 1600, "correction", "2026-04-02T10:00:00Z"),
    ]);
    expect(costAt(tl, T("2026-03-20T00:00:00Z"))?.cents).toBe(1000);
    expect(costAt(tl, T("2026-04-01T12:00:00Z"))?.cents).toBe(1600);
  });

  it("départage deux saisies simultanées par leur ordre d'enregistrement", () => {
    const tl = buildTimeline([
      ev(2, 900, "correction", "2026-03-10T10:00:00Z"),
      ev(1, 1000, "saisie", "2026-03-10T10:00:00Z"),
    ]);
    expect(currentCost(tl)).toBe(900);
    expect(buildTimeline([])).toBeNull();
    expect(costAt(null, 0)).toBeNull();
  });
});

describe("TVA", () => {
  const periods: FiscalPeriod[] = [
    { from: "2000-01-01", kind: "franchise", rate: 0, label: "franchise" },
    { from: "2027-01-01", kind: "marge", rate: 0.2, label: "marge" },
  ];

  it("applique le régime de la date, à minuit heure de Paris", () => {
    expect(regimeAt(T("2026-12-31T22:59:00Z"), periods).kind).toBe("franchise");
    expect(regimeAt(T("2026-12-31T23:00:00Z"), periods).kind).toBe("marge");
  });

  it("franchise : HT = TTC", () => {
    expect(untax(periods[0], 5000, null)).toEqual({ htCents: 5000, vatCents: 0 });
  });

  it("TVA sur la marge, inconnue sans coût, nulle sur une vente à perte", () => {
    expect(untax(periods[1], 6000, 1200)).toEqual({ htCents: 5200, vatCents: 800 });
    expect(untax(periods[1], 6000, null)).toEqual({ htCents: null, vatCents: null });
    expect(untax(periods[1], 1000, 1500)).toEqual({ htCents: 1000, vatCents: 0 });
  });

  it("régime normal : TVA sur le prix", () => {
    expect(untax({ from: "2000-01-01", kind: "normal", rate: 0.2, label: "" }, 1200, null)).toEqual({
      htCents: 1000,
      vatCents: 200,
    });
  });
});

describe("ventes et marge réalisée", () => {
  const costs: Record<string, number> = { "1": 1000, "2": 500 };
  const ctx: SaleContext = {
    costAt: (v) => (costs[v] !== undefined ? { cents: costs[v], backfilled: v === "2" } : null),
    productOf: (v) =>
      v === "1"
        ? { productId: "p1", category: "tops", listedAt: T("2026-03-01T00:00:00Z") }
        : v === "2"
          ? { productId: "p2", category: "skirts", listedAt: null }
          : null,
  };
  const order = (id: string, lines: OrderInput["lines"], over: Partial<OrderInput> = {}): OrderInput => ({
    id,
    name: `#${id}`,
    createdAt: T("2026-03-11T10:00:00Z"),
    cancelled: false,
    lines,
    ...over,
  });

  it("calcule CA, coût des ventes et marge, sans inventer le coût manquant", () => {
    const lines = saleLines(
      [
        order("a", [
          { variantId: "1", title: "Top", quantity: 2, revenue: 50 },
          { variantId: "3", title: "Sans coût", quantity: 1, revenue: 30 },
        ]),
        order("b", [{ variantId: "1", title: "Top", quantity: 1, revenue: 25 }], { cancelled: true }),
      ],
      [],
      ctx,
    );
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ cogsCents: 2000, marginCents: 3000, daysToSell: 10, category: "tops" });
    expect(lines[1]).toMatchObject({ cogsCents: null, marginCents: null, category: "none" });
    const s = summarizeSales(lines);
    expect(s).toMatchObject({
      pieces: 3,
      revenueTtc: 80,
      revenueHt: 80,
      cogs: 20,
      margin: 30,
      uncostedLines: 1,
      uncostedRevenue: 30,
    });
    expect(s.marginRate).toBeCloseTo(0.6);
    expect(s.costCoverage).toBeCloseTo(50 / 80);
  });

  it("retire du coût les pièces rendues en stock, garde les remboursées sans retour", () => {
    const o = order("a", [
      { variantId: "1", title: "Top", quantity: 2, revenue: 50 },
      { variantId: "2", title: "Jupe", quantity: 1, revenue: 20 },
    ]);
    const lines = saleLines(
      [o],
      [
        { orderId: "a", variantId: "1", quantity: 1, amount: 25, restocked: true },
        { orderId: "a", variantId: "2", quantity: 1, amount: 20, restocked: false },
      ],
      ctx,
    );
    expect(lines[0]).toMatchObject({ quantity: 1, returned: 1, ttcCents: 2500, cogsCents: 1000, marginCents: 1500 });
    /* Remboursée sans retour : CA nul, coût gardé → perte. */
    expect(lines[1]).toMatchObject({ quantity: 1, ttcCents: 0, cogsCents: 500, marginCents: -500, backfilled: true });
    expect(summarizeSales(lines).margin).toBe(10);
    expect(marginByOrder(lines).get("a")).toBe(1000);
  });

  it("n'impute pas plus de remboursement qu'une ligne n'a rapporté", () => {
    const lines = saleLines(
      [
        order("a", [
          { variantId: "1", title: "Top", quantity: 1, revenue: 25 },
          { variantId: "1", title: "Top", quantity: 1, revenue: 25 },
        ]),
      ],
      [{ orderId: "a", variantId: "1", quantity: 2, amount: 50, restocked: true }],
      ctx,
    );
    expect(lines.map((l) => [l.quantity, l.ttcCents, l.cogsCents])).toEqual([
      [0, 0, 0],
      [0, 0, 0],
    ]);
  });

  it("regroupe par rayon, du plus gros CA au plus petit", () => {
    const lines = saleLines(
      [
        order("a", [
          { variantId: "2", title: "Jupe", quantity: 1, revenue: 20 },
          { variantId: "1", title: "Top", quantity: 1, revenue: 40 },
        ]),
      ],
      [],
      ctx,
    );
    expect(salesByCategory(lines).map((c) => [c.key, c.label, c.summary.revenueTtc])).toEqual([
      ["tops", "Tops", 40],
      ["skirts", "Jupes", 20],
    ]);
  });
});

describe("âge du stock", () => {
  const line = (ageDays: number, cost: number | null, state: StockLine["state"] = "stock"): StockLine => ({
    productId: "1",
    variantId: String(ageDays),
    handle: "h",
    title: "t",
    variant: null,
    sku: null,
    image: null,
    category: "tops",
    productType: "",
    size: "M",
    state,
    quantity: 1,
    price: 30,
    cost,
    ageDays,
    createdAt: 0,
  });

  it("répartit le stock par ancienneté, au coût connu et au prix", () => {
    const b = stockAging([line(5, 10), line(30, null), line(31, 8), line(200, 4), line(400, 4, "sold")]);
    expect(b.map((x) => [x.key, x.pieces, x.costValue, x.costedPieces, x.commercialValue])).toEqual([
      ["0-30", 2, 10, 1, 60],
      ["31-90", 1, 8, 1, 30],
      ["91-180", 0, 0, 0, 0],
      ["180+", 1, 4, 1, 30],
    ]);
  });
});

describe("lots d'achat", () => {
  const items = (prices: (number | null)[]) =>
    prices.map((p, i) => ({ variantId: String(i + 1), productId: "9", priceCents: p }));

  it("répartit à parts égales, au centime près", () => {
    const parts = allocateLot(1000, items([null, null, null]), "equal");
    expect([...(parts as Map<string, number>).values()]).toEqual([334, 333, 333]);
  });

  it("répartit au prorata du prix, somme exacte", () => {
    const parts = allocateLot(21200, items([8000, 1500, 1500, 2999]), "price") as Map<string, number>;
    const total = [...parts.values()].reduce((s, v) => s + v, 0);
    expect(total).toBe(21200);
    expect(parts.get("1")).toBeGreaterThan(parts.get("2") as number);
    /* Même prix : même part, à un centime près (le reste va à l'une des deux). */
    expect(Math.abs((parts.get("2") as number) - (parts.get("3") as number))).toBeLessThanOrEqual(1);
  });

  it("refuse une répartition au prix sans prix, ou vide", () => {
    expect(allocateLot(1000, items([1000, null]), "price")).toBeNull();
    expect(allocateLot(1000, [], "equal")).toBeNull();
  });

  it("donne la même répartition quel que soit l'ordre de la sélection", () => {
    const a = allocateLot(1001, items([300, 300, 300]), "price");
    const b = allocateLot(1001, [...items([300, 300, 300])].reverse(), "price");
    expect([...(a as Map<string, number>)]).toEqual([...(b as Map<string, number>)]);
  });

  it("revalide un lot reçu", () => {
    const ok = validateLot(
      {
        label: " Vide-dressing ",
        purchasedOn: "2026-12-01",
        total: "200",
        fees: "12,5",
        allocation: "price",
        items: [
          { variantId: "1", productId: "9" },
          { variantId: "1", productId: "9" },
        ],
      },
      "2026-12-08",
    );
    expect(ok).toEqual({
      lot: {
        label: "Vide-dressing",
        supplier: null,
        purchasedOn: "2026-12-01",
        totalCents: 20000,
        feesCents: 1250,
        allocation: "price",
        note: null,
        items: [{ variantId: "1", productId: "9" }],
      },
    });
    expect(
      validateLot(
        {
          label: "x",
          purchasedOn: "2026-12-09",
          total: "1",
          allocation: "equal",
          items: [{ variantId: "1", productId: "9" }],
        },
        "2026-12-08",
      ),
    ).toEqual({ error: "Date d'achat invalide." });
    expect(
      validateLot(
        { label: "x", purchasedOn: "2026-12-01", total: "abc", allocation: "equal", items: [] },
        "2026-12-08",
      ),
    ).toHaveProperty("error");
    expect(
      validateLot({ label: "x", purchasedOn: "2026-12-01", total: "1", allocation: "equal", items: [] }, "2026-12-08"),
    ).toEqual({ error: "Choisir au moins une pièce." });
  });
});
