import "server-only";
import { adminConfigured, adminFetch } from "@/lib/shopify/admin";

/**
 * Domaine myshopify actuel de la boutique, tel que Shopify le donne.
 * SHOPIFY_STORE_DOMAIN peut en être un autre, toujours valable (domaine
 * d'origine d'une boutique renommée) : c'est celui-ci que Shopify met
 * dans l'en-tête X-Shopify-Shop-Domain des webhooks. Lu une fois par
 * heure et par instance ; null si l'Admin API ne répond pas.
 */
let cached: { domain: string; at: number } | null = null;

export async function ownShopDomain(): Promise<string | null> {
  if (cached && Date.now() - cached.at < 3_600_000) return cached.domain;
  if (!adminConfigured()) return null;
  try {
    const d = await adminFetch<{ shop: { myshopifyDomain: string } }>(`query { shop { myshopifyDomain } }`, {});
    const domain = d.shop.myshopifyDomain.trim().toLowerCase();
    cached = { domain, at: Date.now() };
    return domain;
  } catch {
    return null;
  }
}
