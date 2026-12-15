"use server";

import { adminEmail } from "@/lib/auth/admin-access";
import { adminConfigured } from "@/lib/shopify/admin";
import { connectWebhookSubscriptions, type ConnectReport } from "@/lib/shopify/webhook-subscriptions";

/* ══════════════════════════════════════════════════════════════
   Brancher les webhooks Shopify (bouton de la section 08)

   Endpoint HTTP public comme toute Server Action : la session admin
   est relue à chaque appel. Aucune entrée : l'adresse et les sujets
   sont fixés côté serveur.
   ══════════════════════════════════════════════════════════════ */

export type WebhookActionResult = { ok: true; report: ConnectReport } | { ok: false; error: string };

export async function connectWebhooks(): Promise<WebhookActionResult> {
  if (!(await adminEmail())) return { ok: false, error: "Accès refusé." };
  if (!adminConfigured()) return { ok: false, error: "Accès Admin Shopify non configuré." };
  try {
    return { ok: true, report: await connectWebhookSubscriptions() };
  } catch (err) {
    console.error("[webhook-actions]", err);
    return {
      ok: false,
      error: `Shopify a refusé la demande : ${err instanceof Error ? err.message.slice(0, 200) : "erreur inconnue"}`,
    };
  }
}
