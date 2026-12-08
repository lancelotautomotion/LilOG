import "server-only";
import { DB_OFF_NOTICE } from "@/lib/admin/internal-costs";
import { fetchRefunds, ShopifyDataError, type OrderRow } from "@/lib/dashboard/shopify-data";
import { db, dbConfigured } from "@/lib/db/client";
import { costEvents } from "@/lib/db/costs";
import { categoryForProduct } from "@/lib/categories";
import { gidNumber, type CatalogueProduct } from "@/lib/ops/catalogue";
import { buildTimeline, costAt, type CostTimeline } from "@/lib/ops/cost-timeline";
import { saleLines, type OrderInput, type RefundInput, type SaleContext, type SaleLine } from "@/lib/ops/finance";
import { NO_CATEGORY } from "@/lib/ops/inventory";

/* ══════════════════════════════════════════════════════════════
   SALES.SYS — le journal des ventes, branché sur les vraies sources

   Un seul assemblage pour toute la console : la marge du cockpit, celle
   de la conversion et celle du module Finance passent toutes par ici,
   donc par le même moteur (`saleLines`) et les mêmes coûts datés.
   ══════════════════════════════════════════════════════════════ */

export interface CostBook {
  /** "ok" : registre lu. "off" : base non configurée. "error" : base injoignable. */
  status: "ok" | "off" | "error";
  notice: string | null;
  timelines: Map<string, CostTimeline>;
}

/** Le registre des coûts, sous forme de chronologies par variante. */
export async function loadCostBook(): Promise<CostBook> {
  if (!dbConfigured()) return { status: "off", notice: DB_OFF_NOTICE, timelines: new Map() };
  try {
    const events = await costEvents(await db());
    const timelines = new Map<string, CostTimeline>();
    for (const [variantId, list] of events) {
      const t = buildTimeline(list);
      if (t) timelines.set(variantId, t);
    }
    return { status: "ok", notice: null, timelines };
  } catch (err) {
    console.error("[sales/costs]", err);
    return {
      status: "error",
      notice: "Base interne injoignable : marge et coût des ventes indisponibles pour l'instant.",
      timelines: new Map(),
    };
  }
}

type ProductRef = ReturnType<SaleContext["productOf"]>;

/** Variante (identifiant numérique) → fiche, rayon et date de mise en ligne. */
export function productIndex(products: readonly CatalogueProduct[]): Map<string, NonNullable<ProductRef>> {
  const out = new Map<string, NonNullable<ProductRef>>();
  for (const p of products) {
    const ref = {
      productId: gidNumber(p.id),
      category: categoryForProduct(p.collections, p.productType)?.catKey ?? NO_CATEGORY,
      listedAt: p.publishedAt,
    };
    for (const v of p.variants) out.set(gidNumber(v.id), ref);
  }
  return out;
}

export interface SalesRead {
  lines: SaleLine[];
  notices: string[];
}

const toInput = (o: OrderRow): OrderInput => ({
  id: o.id,
  name: o.name,
  createdAt: o.createdAt,
  cancelled: o.cancelled,
  lines: o.lines.map((l) => ({ ...l, variantId: l.variantId ? gidNumber(l.variantId) : null })),
});

/**
 * Lignes de vente des commandes données. Les remboursements ne sont lus
 * (une requête Shopify) que pour les commandes qui en ont.
 */
export async function salesOf(
  orders: readonly OrderRow[],
  products: readonly CatalogueProduct[] | null,
  book: CostBook,
  fresh = false,
): Promise<SalesRead> {
  const notices: string[] = [];
  const kept = orders.filter((o) => !o.cancelled);

  let refunds: RefundInput[] = [];
  const refunded = kept.filter((o) => o.refunded > 0).map((o) => o.id);
  if (refunded.length > 0) {
    try {
      refunds = (await fetchRefunds(refunded, fresh)).map((r) => ({
        ...r,
        variantId: r.variantId ? gidNumber(r.variantId) : null,
      }));
    } catch (err) {
      if (!(err instanceof ShopifyDataError)) console.error("[sales/refunds]", err);
      notices.push(
        `Remboursements illisibles (${err instanceof Error ? err.message : "erreur Shopify"}) : CA et marge comptés sans eux.`,
      );
    }
  }

  const index = products ? productIndex(products) : new Map<string, NonNullable<ProductRef>>();
  const lines = saleLines(kept.map(toInput), refunds, {
    costAt: (variantId, t) => costAt(book.timelines.get(variantId) ?? null, t),
    productOf: (variantId) => index.get(variantId) ?? null,
  });

  const partial = kept.filter((o) => o.moreLines).length;
  if (partial > 0) {
    notices.push(
      `${partial} commande${partial > 1 ? "s" : ""} de plus de 10 pièces : seules les 10 premières lignes entrent dans le coût des ventes.`,
    );
  }
  return { lines, notices };
}
