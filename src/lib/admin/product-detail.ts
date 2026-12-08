import "server-only";
import { DB_OFF_NOTICE } from "@/lib/admin/internal-costs";
import { shopifyAdminBase } from "@/lib/admin/stock";
import { db, dbConfigured } from "@/lib/db/client";
import { costHistory, type CostHistoryRow } from "@/lib/db/costs";
import { adminConfigured, fetchProduct, ShopifyDataError } from "@/lib/dashboard/shopify-data";
import { stockLines, type StockLine } from "@/lib/ops/inventory";

/* ══════════════════════════════════════════════════════════════
   Page d'une pièce (module 02) : ses variantes telles que Shopify les
   voit, leur coût d'achat courant et tout l'historique des saisies.
   ══════════════════════════════════════════════════════════════ */

export interface ProductDetail {
  status: "ok" | "missing" | "error";
  message?: string;
  currency: string;
  /** Une ligne par variante (même forme que l'inventaire). */
  lines: StockLine[];
  productStatus: string;
  history: CostHistoryRow[];
  costEntry: boolean;
  notices: string[];
  adminBase: string | null;
}

export async function loadProductDetail(productId: string): Promise<ProductDetail> {
  const base: ProductDetail = {
    status: "ok",
    currency: "EUR",
    lines: [],
    productStatus: "",
    history: [],
    costEntry: false,
    notices: [],
    adminBase: shopifyAdminBase(),
  };
  if (!adminConfigured()) {
    return {
      ...base,
      status: "error",
      message: "Shopify Admin non configuré : renseigner les identifiants de l'appli dans Vercel.",
    };
  }

  const historyP: Promise<CostHistoryRow[] | "off" | "error"> = dbConfigured()
    ? db()
        .then((sql) => costHistory(sql, productId))
        .catch((err) => {
          console.error("[product-detail]", err);
          return "error" as const;
        })
    : Promise.resolve("off" as const);

  let product;
  try {
    product = (await fetchProduct(productId)).product;
  } catch (err) {
    const message = err instanceof ShopifyDataError ? err.message : "La fiche Shopify n'a pas pu être lue.";
    return { ...base, status: "error", message };
  }
  if (!product) return { ...base, status: "missing", message: "Cette fiche n'existe pas (ou plus) dans Shopify." };

  const history = await historyP;
  const rows = Array.isArray(history) ? history : [];
  /* Coût courant : la saisie la plus récente de chaque variante (l'historique est trié). */
  const current = new Map<string, number>();
  for (const h of rows) if (!current.has(h.variantId)) current.set(h.variantId, h.cents / 100);

  const notices: string[] = [];
  if (history === "off") notices.push(DB_OFF_NOTICE);
  if (history === "error") notices.push("Base interne injoignable : coûts et historique indisponibles pour l'instant.");

  return {
    ...base,
    /* Une fiche archivée n'a pas de ligne de stock : on la lit comme en
       vente, pour pouvoir consulter et corriger ses coûts après coup. Son
       vrai statut reste affiché à part (productStatus). */
    lines: stockLines(
      [{ ...product, status: product.status === "ARCHIVED" ? "ACTIVE" : product.status, giftCard: false }],
      {
        now: Date.now(),
        costOf: (v) => current.get(v) ?? null,
      },
    ),
    productStatus: product.status,
    history: rows,
    costEntry: Array.isArray(history),
    notices,
  };
}
