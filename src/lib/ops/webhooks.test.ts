import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  ago,
  resourceIdOf,
  scopesOf,
  shopMatches,
  verifyShopifyHmac,
  webhookCheck,
  webhookMeta,
  type WebhookStats,
} from "./webhooks";

const enc = (s: string) => new TextEncoder().encode(s);
const sign = (body: string, secret: string) => createHmac("sha256", secret).update(body).digest("base64");

describe("verifyShopifyHmac", () => {
  const body = '{"id":8123456789,"title":"Top"}';

  it("accepte la signature du corps brut", () => {
    expect(verifyShopifyHmac(enc(body), sign(body, "s3cret"), ["s3cret"])).toBe(true);
  });

  it("accepte n'importe laquelle des clés configurées", () => {
    expect(verifyShopifyHmac(enc(body), sign(body, "app"), ["boutique", "app"])).toBe(true);
  });

  it("refuse un corps modifié, une autre clé, un en-tête absent ou mal formé", () => {
    const h = sign(body, "s3cret");
    expect(verifyShopifyHmac(enc(body + " "), h, ["s3cret"])).toBe(false);
    expect(verifyShopifyHmac(enc(body), h, ["autre"])).toBe(false);
    expect(verifyShopifyHmac(enc(body), null, ["s3cret"])).toBe(false);
    expect(verifyShopifyHmac(enc(body), "abc", ["s3cret"])).toBe(false);
    expect(verifyShopifyHmac(enc(body), (h[0] === "A" ? "B" : "A") + h.slice(1), ["s3cret"])).toBe(false);
  });

  it("refuse tout sans clé", () => {
    expect(verifyShopifyHmac(enc(body), sign(body, ""), [])).toBe(false);
    expect(verifyShopifyHmac(enc(body), sign(body, ""), [""])).toBe(false);
  });
});

describe("webhookMeta", () => {
  const headers = (h: Record<string, string>) => (n: string) => h[n] ?? null;

  it("lit l'événement, le sujet, l'émission et la boutique", () => {
    expect(
      webhookMeta(
        headers({
          "x-shopify-event-id": "98880550-7158-44d4-b7cd-2c97c8a091b5",
          "x-shopify-topic": "products/update",
          "x-shopify-triggered-at": "2026-12-08T10:00:00.000Z",
          "x-shopify-shop-domain": "LilOG.myshopify.com",
        }),
      ),
    ).toEqual({
      eventId: "98880550-7158-44d4-b7cd-2c97c8a091b5",
      topic: "products/update",
      triggeredAt: Date.parse("2026-12-08T10:00:00.000Z"),
      shop: "lilog.myshopify.com",
    });
  });

  it("se rabat sur l'identifiant de livraison", () => {
    const m = webhookMeta(headers({ "x-shopify-webhook-id": "b54557e4", "x-shopify-topic": "orders/create" }));
    expect(m?.eventId).toBe("b54557e4");
    expect(m?.triggeredAt).toBeNull();
    expect(m?.shop).toBeNull();
  });

  it("refuse un identifiant ou un sujet absent ou suspect", () => {
    expect(webhookMeta(headers({ "x-shopify-topic": "orders/create" }))).toBeNull();
    expect(webhookMeta(headers({ "x-shopify-event-id": "a", "x-shopify-topic": "DROP TABLE" }))).toBeNull();
    expect(webhookMeta(headers({ "x-shopify-event-id": "a b", "x-shopify-topic": "orders/create" }))).toBeNull();
  });
});

describe("sujets", () => {
  it("une commande rend périmés les commandes et le catalogue", () => {
    expect(scopesOf("orders/create")).toEqual(["orders", "catalogue"]);
    expect(scopesOf("products/update")).toEqual(["catalogue"]);
  });

  it("un sujet inconnu n'a aucun effet", () => {
    expect(scopesOf("customers/create")).toBeNull();
    expect(scopesOf("constructor")).toBeNull();
  });
});

describe("shopMatches", () => {
  it("compare au domaine myshopify configuré", () => {
    expect(shopMatches("lilog.myshopify.com", "LilOG.myshopify.com")).toBe(true);
    expect(shopMatches("autre.myshopify.com", "lilog.myshopify.com")).toBe(false);
    expect(shopMatches(null, "https://lilog.myshopify.com/")).toBe(false);
  });

  it("s'en remet à la signature avec un domaine personnalisé", () => {
    expect(shopMatches("autre.myshopify.com", "shop.lil-og.com")).toBe(true);
    expect(shopMatches(null, undefined)).toBe(true);
  });
});

describe("resourceIdOf", () => {
  it("garde l'identifiant de la fiche ou de la commande, jamais le reste", () => {
    expect(resourceIdOf("products/create", enc('{"id":8123456789,"title":"Top"}'))).toBe("8123456789");
    expect(resourceIdOf("refunds/create", enc('{"id":1,"order_id":5550001}'))).toBe("5550001");
  });

  it("ignore un corps illisible ou un identifiant non numérique", () => {
    expect(resourceIdOf("products/create", enc("pas du json"))).toBeNull();
    expect(resourceIdOf("products/create", enc('{"id":"gid://shopify/Product/1"}'))).toBeNull();
    expect(resourceIdOf("products/create", enc("[1]"))).toBeNull();
  });
});

describe("webhookCheck", () => {
  const now = Date.parse("2026-12-08T12:00:00Z");
  const stats = (s: Partial<WebhookStats>): WebhookStats => ({
    day: 3,
    failed: 0,
    lastFailure: null,
    stuck: 0,
    lastAt: now - 4 * 60_000,
    lastTopic: "products/update",
    rejected: null,
    ...s,
  });

  it("éteint sans clé ou sans base", () => {
    expect(webhookCheck({ secret: false, db: true, stats: null, error: false }, now).status).toBe("off");
    expect(webhookCheck({ secret: true, db: false, stats: null, error: false }, now).status).toBe("off");
  });

  it("en panne si le journal est illisible", () => {
    expect(webhookCheck({ secret: true, db: true, stats: null, error: true }, now).status).toBe("down");
  });

  it("signale l'absence d'abonnement, les échecs et les attentes", () => {
    expect(webhookCheck({ secret: true, db: true, stats: stats({ lastAt: null }), error: false }, now).status).toBe(
      "warn",
    );
    const failed = webhookCheck(
      { secret: true, db: true, stats: stats({ failed: 2, lastFailure: "Catalogue Shopify illisible" }), error: false },
      now,
    );
    expect(failed.status).toBe("warn");
    expect(failed.detail).toContain("2 traitements en échec");
    expect(failed.detail).toContain("Catalogue Shopify illisible");
    expect(webhookCheck({ secret: true, db: true, stats: stats({ stuck: 1 }), error: false }, now).status).toBe("warn");
  });

  it("distingue un refus de signature d'un abonnement manquant", () => {
    const rejected = { reason: "signature" as const, at: now - 2 * 60_000, topic: "products/update" };
    const never = webhookCheck({ secret: true, db: true, stats: stats({ lastAt: null, rejected }), error: false }, now);
    expect(never.status).toBe("down");
    expect(never.detail).toContain("signature ne correspond");
    expect(never.detail).toContain("SHOPIFY_ADMIN_CLIENT_SECRET");
    expect(never.detail).toContain("dernier refus : products/update il y a 2 min");
    const legacy = webhookCheck(
      { secret: true, db: true, stats: stats({ lastAt: null, rejected }), error: false, legacyToken: true },
      now,
    );
    expect(legacy.detail).toContain("SHOPIFY_WEBHOOK_SECRET");
    const shop = webhookCheck(
      {
        secret: true,
        db: true,
        stats: stats({ lastAt: null, rejected: { ...rejected, reason: "shop" } }),
        error: false,
      },
      now,
    );
    expect(shop.detail).toContain("SHOPIFY_STORE_DOMAIN");
    /* Une livraison acceptée depuis efface l'alerte ; un vieux refus aussi. */
    expect(webhookCheck({ secret: true, db: true, stats: stats({ rejected }), error: false }, now).status).toBe("down");
    expect(
      webhookCheck(
        { secret: true, db: true, stats: stats({ rejected: { ...rejected, at: now - 3_600_000 } }), error: false },
        now,
      ).status,
    ).toBe("ok");
    expect(
      webhookCheck(
        {
          secret: true,
          db: true,
          stats: stats({ lastAt: null, rejected: { ...rejected, at: now - 8 * 86_400_000 } }),
          error: false,
        },
        now,
      ).status,
    ).toBe("warn");
  });

  it("résume l'activité quand tout va bien", () => {
    expect(webhookCheck({ secret: true, db: true, stats: stats({}), error: false }, now)).toEqual({
      status: "ok",
      detail: "3 reçus sur 24 h · dernier : products/update il y a 4 min.",
    });
  });

  it("ago arrondit lisiblement", () => {
    expect(ago(now - 30_000, now)).toBe("à l'instant");
    expect(ago(now - 3 * 3_600_000, now)).toBe("il y a 3 h");
    expect(ago(now - 3 * 86_400_000, now)).toBe("il y a 3 j");
  });
});
