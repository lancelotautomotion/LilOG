import "server-only";
import { loadCostLookup } from "@/lib/admin/internal-costs";
import { adminConfigured, fetchCatalogue, ShopifyDataError } from "@/lib/dashboard/shopify-data";
import { stockLines, type StockLine } from "@/lib/ops/inventory";

/* ══════════════════════════════════════════════════════════════
   STOCK.EXE — données du module 02 · Inventory & Stock

   Lit le catalogue partagé (aucune requête Shopify de plus que le
   reste de la console) et les coûts d'achat de la base interne, puis
   les découpe en lignes de stock. Les agrégats sont calculés par le
   navigateur avec les mêmes fonctions pures (`summarize`, `byCategory`),
   pour suivre les filtres sans aller-retour.
   ══════════════════════════════════════════════════════════════ */

export interface StockPayload {
  generatedAt: number;
  currency: string;
  status: "ok" | "unconfigured" | "error";
  message?: string;
  lines: StockLine[];
  /** Quantités lues variante par variante (portée read_inventory). */
  quantities: boolean;
  /** Des coûts d'achat existent pour au moins une pièce. */
  hasCosts: boolean;
  /** La base interne répond : les coûts peuvent être saisis. */
  costEntry: boolean;
  notices: string[];
  /** Racine de l'admin Shopify de la boutique, pour les liens « ouvrir dans Shopify ». */
  adminBase: string | null;
}

const CURRENCY = "EUR";

export function shopifyAdminBase(): string | null {
  const domain = process.env.SHOPIFY_STORE_DOMAIN;
  return domain && /^[a-z0-9.-]+$/i.test(domain) ? `https://${domain}/admin` : null;
}

export async function buildStock(fresh = false): Promise<StockPayload> {
  const base = {
    generatedAt: Date.now(),
    currency: CURRENCY,
    lines: [] as StockLine[],
    quantities: false,
    hasCosts: false,
    costEntry: false,
    notices: [] as string[],
    adminBase: shopifyAdminBase(),
  };
  if (!adminConfigured()) {
    return {
      ...base,
      status: "unconfigured",
      message: "Shopify Admin non configuré : renseigner les identifiants de l'appli dans Vercel.",
    };
  }

  const costsP = loadCostLookup();
  let catalogue;
  try {
    catalogue = await fetchCatalogue(fresh);
  } catch (err) {
    const message =
      err instanceof ShopifyDataError
        ? err.message
        : "Le catalogue Shopify n'a pas pu être lu. Réessayer dans un instant.";
    if (!(err instanceof ShopifyDataError)) console.error("[admin/stock]", err);
    return { ...base, status: "error", message };
  }
  const costs = await costsP;

  const lines = stockLines(catalogue.products, { now: base.generatedAt, costOf: costs.costOf });
  const notices: string[] = [];
  if (costs.notice) notices.push(costs.notice);
  if (catalogue.truncated) notices.push("Catalogue de plus de 5 000 fiches : l'inventaire n'en montre qu'une partie.");
  if (!catalogue.costs) {
    notices.push(
      "Quantités lues au niveau de la fiche : ajouter la portée read_inventory à l'appli Shopify pour savoir quelles pièces sont vendues.",
    );
  }
  if (catalogue.sizeNotice) notices.push(catalogue.sizeNotice);

  return {
    ...base,
    status: "ok",
    lines,
    quantities: catalogue.costs,
    hasCosts: lines.some((l) => l.cost !== null),
    costEntry: costs.status === "ok",
    notices,
  };
}
