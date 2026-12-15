/* ══════════════════════════════════════════════════════════════
   POST /api/webhooks/shopify — « Shopify a changé »

   Route publique : seule la signature fait foi. Rien n'est traité
   avant qu'elle soit vérifiée (HMAC-SHA256 du corps brut, à temps
   constant, avec SHOPIFY_WEBHOOK_SECRET ou le secret de l'appli).

   Ensuite :
   1. l'événement est journalisé une fois (X-Shopify-Event-Id) : une
      livraison répétée reçoit 200 et n'a aucun effet ;
   2. les caches antérieurs deviennent périmés sur toutes les instances ;
   3. après la réponse (`after`), le catalogue est relu et les tâches
      alignées.
   Le corps n'est jamais conservé ni journalisé.

   Réponses : 200 dès que l'événement est enregistré (Shopify attend
   une réponse en moins de 5 s), 401 sans signature valable, 500 si la
   base ne répond pas, pour que Shopify réessaie.
   ══════════════════════════════════════════════════════════════ */

import { after } from "next/server";
import { processPendingEvents } from "@/lib/admin/webhook-sync";
import { db, dbConfigured } from "@/lib/db/client";
import { markChanged, recordRejection, recordWebhook } from "@/lib/db/sync";
import {
  MAX_WEBHOOK_BYTES,
  type RejectReason,
  resourceIdOf,
  scopesOf,
  shopMatches,
  verifyShopifyHmac,
  webhookMeta,
} from "@/lib/ops/webhooks";
import { ownShopDomain } from "@/lib/shopify/shop-domain";
import { webhookSecrets } from "@/lib/shopify/webhook-secrets";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const reply = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });

/* Un refus est noté pour SYSTEM HEALTH (sinon il ressemble à un webhook
   jamais envoyé), au plus une fois toutes les 5 s par motif et par
   instance : une rafale de requêtes forgées ne martèle pas la base.
   Seuls le motif et le sujet annoncé sont gardés. */
const lastNoted = new Map<RejectReason, number>();
async function reject(reason: RejectReason, request: Request, detail: string | null = null): Promise<Response> {
  const topic = request.headers.get("x-shopify-topic");
  console.warn(`[webhooks/shopify] livraison refusée : ${reason}`);
  const now = Date.now();
  if (dbConfigured() && topic && now - (lastNoted.get(reason) ?? 0) > 5_000) {
    lastNoted.set(reason, now);
    try {
      await recordRejection(
        await db(),
        reason,
        /^[a-z_]{1,30}\/[a-z_]{1,30}$/.test(topic) ? topic : null,
        new Date(now),
        detail,
      );
    } catch {
      /* La trace est un confort : le refus tient sans elle. */
    }
  }
  return reply(401);
}

export async function POST(request: Request) {
  const secrets = webhookSecrets();
  if (secrets.length === 0) return reply(401);

  if (Number(request.headers.get("content-length") ?? 0) > MAX_WEBHOOK_BYTES) return reply(413);
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.byteLength > MAX_WEBHOOK_BYTES) return reply(413);
  if (!verifyShopifyHmac(body, request.headers.get("x-shopify-hmac-sha256"), secrets))
    return reject("signature", request);

  const meta = webhookMeta((name) => request.headers.get(name));
  if (!meta) return reply(400);
  /* SHOPIFY_STORE_DOMAIN peut être l'ancien domaine myshopify d'une
     boutique renommée : on compare alors au domaine actuel, lu dans Shopify. */
  if (!shopMatches(meta.shop, process.env.SHOPIFY_STORE_DOMAIN)) {
    const own = await ownShopDomain();
    if (meta.shop === null || meta.shop !== own) {
      const configured = (process.env.SHOPIFY_STORE_DOMAIN ?? "").trim().toLowerCase().slice(0, 60);
      return reject(
        "shop",
        request,
        `reçu : ${meta.shop ?? "aucun"} · Vercel : ${configured} · Shopify : ${own ?? "illisible"}`,
      );
    }
  }

  /* Sans base, rien à journaliser ni à aligner : accusé de réception,
     pour que Shopify ne réessaie pas en vain. */
  if (!dbConfigured()) return reply(200);

  const scopes = scopesOf(meta.topic);
  try {
    const sql = await db();
    const isNew = await recordWebhook(sql, {
      ...meta,
      resourceId: resourceIdOf(meta.topic, body),
      status: scopes ? "pending" : "ignored",
    });
    if (isNew && scopes) {
      await markChanged(sql, scopes, new Date());
      after(processPendingEvents);
    }
  } catch (err) {
    console.error("[webhooks/shopify]", err);
    return reply(500);
  }
  return reply(200);
}
