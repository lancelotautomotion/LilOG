import "server-only";

/**
 * Clés de signature des webhooks Shopify. Un webhook créé dans l'admin
 * de la boutique (Paramètres → Notifications → Webhooks) est signé avec
 * la clé affichée sous la liste : SHOPIFY_WEBHOOK_SECRET. Un webhook
 * déclaré dans l'appli du Dev Dashboard est signé avec le secret de
 * l'appli : SHOPIFY_ADMIN_CLIENT_SECRET, déjà présent. Aucune valeur
 * n'est jamais journalisée.
 */
export function webhookSecrets(): string[] {
  return [process.env.SHOPIFY_WEBHOOK_SECRET, process.env.SHOPIFY_ADMIN_CLIENT_SECRET]
    .map((s) => (s ?? "").trim())
    .filter((s) => s.length > 0);
}
