/* ══════════════════════════════════════════════════════════════
   WEBHOOKS.SYS — règles des webhooks Shopify (pures, testées)

   Un webhook n'apporte aucune donnée à la console : il dit seulement
   « Shopify a changé ». La console continue de lire Shopify
   directement ; un webhook rend périmés les caches de toutes les
   instances et relance la vérification des fiches (Task Manager).

   Il n'y a donc qu'un seul système de synchronisation, la lecture,
   et deux déclencheurs : l'ouverture de la console (le filet) et le
   webhook (l'accélérateur). Un webhook perdu retarde une mise à jour,
   il ne fausse rien.

   Rien du corps n'est conservé : une commande contient l'adresse et
   l'e-mail de la cliente. Seuls le sujet, l'identifiant de la ressource
   et les horodatages sont journalisés.
   ══════════════════════════════════════════════════════════════ */

import { createHmac, timingSafeEqual } from "node:crypto";

/** Ce qu'un événement rend périmé. */
export type ChangeScope = "catalogue" | "orders";
export const CHANGE_SCOPES: readonly ChangeScope[] = ["catalogue", "orders"];

/**
 * Sujets traités. Une commande ou un remboursement change aussi le
 * stock, donc le catalogue (pièce vendue, pièce remise en stock).
 * Tout autre sujet est accepté, journalisé « ignoré », sans effet.
 */
export const WEBHOOK_TOPICS: Readonly<Record<string, readonly ChangeScope[]>> = {
  "products/create": ["catalogue"],
  "products/update": ["catalogue"],
  "products/delete": ["catalogue"],
  "orders/create": ["orders", "catalogue"],
  "orders/cancelled": ["orders", "catalogue"],
  "refunds/create": ["orders", "catalogue"],
};

export function scopesOf(topic: string): readonly ChangeScope[] | null {
  return Object.prototype.hasOwnProperty.call(WEBHOOK_TOPICS, topic) ? WEBHOOK_TOPICS[topic] : null;
}

/** Une fiche produit pèse quelques kilo-octets ; au-delà, ce n'est pas Shopify. */
export const MAX_WEBHOOK_BYTES = 1_048_576;

const HMAC_RE = /^[A-Za-z0-9+/]{43}=$/;

/**
 * Signature Shopify : HMAC-SHA256 du corps brut, en base64, dans
 * X-Shopify-Hmac-Sha256. Comparaison à temps constant. Plusieurs clés
 * possibles (clé de la boutique, secret de l'appli) : une seule suffit.
 */
export function verifyShopifyHmac(body: Uint8Array, header: string | null, secrets: readonly string[]): boolean {
  if (!header || !HMAC_RE.test(header)) return false;
  const given = Buffer.from(header, "base64");
  let ok = false;
  for (const secret of secrets) {
    if (!secret) continue;
    const expected = createHmac("sha256", secret).update(body).digest();
    /* Pas de sortie anticipée : chaque clé est essayée. */
    if (given.length === expected.length && timingSafeEqual(given, expected)) ok = true;
  }
  return ok;
}

export interface WebhookMeta {
  /** Identifiant de l'événement, commun à toutes ses livraisons (dédoublonnage). */
  eventId: string;
  topic: string;
  /** Quand Shopify a émis l'événement, s'il le dit. */
  triggeredAt: number | null;
  /** Domaine myshopify de la boutique émettrice. */
  shop: string | null;
}

const EVENT_ID_RE = /^[A-Za-z0-9:_-]{1,100}$/;
const TOPIC_RE = /^[a-z_]{1,30}\/[a-z_]{1,30}$/;
const SHOP_RE = /^[a-z0-9][a-z0-9-]{0,60}\.myshopify\.com$/;

/** En-têtes Shopify → métadonnées, ou null s'il en manque une indispensable. */
export function webhookMeta(get: (name: string) => string | null): WebhookMeta | null {
  const eventId = get("x-shopify-event-id") || get("x-shopify-webhook-id");
  const topic = get("x-shopify-topic");
  if (!eventId || !EVENT_ID_RE.test(eventId) || !topic || !TOPIC_RE.test(topic)) return null;
  const t = Date.parse(get("x-shopify-triggered-at") ?? "");
  const shop = (get("x-shopify-shop-domain") ?? "").toLowerCase();
  return { eventId, topic, triggeredAt: Number.isFinite(t) ? t : null, shop: SHOP_RE.test(shop) ? shop : null };
}

/**
 * La boutique émettrice est bien la nôtre. Vérifiable seulement quand
 * SHOPIFY_STORE_DOMAIN est le domaine myshopify ; avec un domaine
 * personnalisé, la signature fait seule foi.
 */
export function shopMatches(shop: string | null, storeDomain: string | undefined): boolean {
  const own = (storeDomain ?? "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/[/:].*$/, "");
  if (!own.endsWith(".myshopify.com")) return true;
  return shop === own;
}

/** Identifiant numérique de la ressource (fiche, commande), pour le journal. */
export function resourceIdOf(topic: string, body: Uint8Array): string | null {
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder().decode(body));
  } catch {
    return null;
  }
  if (!data || typeof data !== "object") return null;
  const o = data as Record<string, unknown>;
  const raw = topic.startsWith("refunds/") ? o.order_id : o.id;
  const id = typeof raw === "number" && Number.isSafeInteger(raw) ? String(raw) : typeof raw === "string" ? raw : "";
  return /^[0-9]{1,20}$/.test(id) ? id : null;
}

/* ── Santé ───────────────────────────────────────────────────────────── */

export interface WebhookStats {
  /** Événements reçus sur 24 h. */
  day: number;
  /** Traitements en échec sur 24 h. */
  failed: number;
  lastFailure: string | null;
  /** En attente depuis plus de 10 minutes. */
  stuck: number;
  lastAt: number | null;
  lastTopic: string | null;
  /** Dernière livraison refusée, tous motifs confondus. */
  rejected: { reason: RejectReason; at: number; topic: string | null; detail?: string | null } | null;
}

/** Pourquoi une livraison d'apparence Shopify a été refusée. */
export type RejectReason = "signature" | "shop";

export type WebhookCheckStatus = "ok" | "warn" | "down" | "off";

export function ago(ms: number, now: number): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 90) return "à l'instant";
  const m = Math.round(s / 60);
  if (m < 90) return `il y a ${m} min`;
  const h = Math.round(m / 60);
  if (h < 36) return `il y a ${h} h`;
  return `il y a ${Math.round(h / 24)} j`;
}

/** État des webhooks pour SYSTEM HEALTH. */
export function webhookCheck(
  input: { secret: boolean; db: boolean; stats: WebhookStats | null; error: boolean; legacyToken?: boolean },
  now: number,
): { status: WebhookCheckStatus; detail: string } {
  const cadence = "sans eux, les changements Shopify apparaissent sous 10 min (cache du catalogue)";
  if (!input.secret)
    return {
      status: "off",
      detail: `Aucune clé de signature (SHOPIFY_WEBHOOK_SECRET, ou secret de l'appli Shopify) ; ${cadence}.`,
    };
  if (!input.db)
    return { status: "off", detail: `Base interne absente : les webhooks ne sont pas traités ; ${cadence}.` };
  if (input.error || !input.stats) return { status: "down", detail: "Journal des webhooks illisible." };
  const s = input.stats;
  /* Un refus plus récent que la dernière livraison acceptée : Shopify
     envoie, la console refuse. C'est une clé ou une boutique à corriger,
     pas un abonnement manquant. */
  const r = s.rejected;
  if (r && now - r.at < 7 * 86_400_000 && (s.lastAt === null || r.at > s.lastAt)) {
    const when = `dernier refus : ${r.topic ?? "?"} ${ago(r.at, now)}`;
    if (r.reason === "shop")
      return {
        status: "down",
        detail:
          `Webhooks bien signés, mais le domaine de boutique annoncé ne correspond pas` +
          (r.detail ? ` (${r.detail})` : "") +
          ` (${when}).`,
      };
    return {
      status: "down",
      detail:
        "Shopify envoie bien les webhooks, mais leur signature ne correspond à aucune clé : " +
        (input.legacyToken
          ? "la console utilise un jeton fixe (SHOPIFY_ADMIN_ACCESS_TOKEN), donc une appli créée dans l'admin Shopify ; " +
            "copier la « clé secrète de l'API » de cette appli dans la variable Vercel SHOPIFY_WEBHOOK_SECRET"
          : "vérifier que SHOPIFY_ADMIN_CLIENT_SECRET dans Vercel est bien le secret actuel de l'appli du Dev Dashboard " +
            "(ou renseigner SHOPIFY_WEBHOOK_SECRET)") +
        `, puis redéployer (${when}).`,
    };
  }
  if (s.lastAt === null)
    return {
      status: "warn",
      detail: `Aucun webhook reçu : abonner Shopify aux fiches, commandes et remboursements ; ${cadence}.`,
    };
  const last = `dernier : ${s.lastTopic ?? "?"} ${ago(s.lastAt, now)}`;
  const day = `${s.day} reçu${s.day > 1 ? "s" : ""} sur 24 h`;
  if (s.failed > 0)
    return {
      status: "warn",
      detail: `${s.failed} traitement${s.failed > 1 ? "s" : ""} en échec sur 24 h${
        s.lastFailure ? ` (${s.lastFailure})` : ""
      } · ${day} · ${last}. L'ouverture de la console rattrape.`,
    };
  if (s.stuck > 0)
    return {
      status: "warn",
      detail: `${s.stuck} événement${s.stuck > 1 ? "s" : ""} en attente depuis plus de 10 min · ${day} · ${last}.`,
    };
  return { status: "ok", detail: `${day} · ${last}.` };
}
