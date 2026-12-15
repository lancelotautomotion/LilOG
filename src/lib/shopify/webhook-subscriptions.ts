import "server-only";
import { adminFetch } from "@/lib/shopify/admin";
import { SITE_URL } from "@/lib/site";

/* ══════════════════════════════════════════════════════════════
   Abonnement des webhooks Shopify, à la demande de l'admin

   Crée, au nom de l'appli déjà connectée, les abonnements qui
   manquent vers /api/webhooks/shopify. Ils sont alors signés avec le
   secret de l'appli (SHOPIFY_ADMIN_CLIENT_SECRET) : rien à copier.

   Idempotent : on lit d'abord ce qui existe, on ne crée que le reste.
   Une mutation n'est jamais rejouée ; seul un refus de VALIDATION du
   schéma (le champ `uri` inconnu d'une ancienne version d'API, rien
   n'a été exécuté) fait réessayer l'autre écriture (`callbackUrl`).
   ══════════════════════════════════════════════════════════════ */

export const WEBHOOK_PATH = "/api/webhooks/shopify";

/** Sujets traités par la route (voir @/lib/ops/webhooks), en notation GraphQL. */
export const SUBSCRIBED_TOPICS = [
  "PRODUCTS_CREATE",
  "PRODUCTS_UPDATE",
  "PRODUCTS_DELETE",
  "ORDERS_CREATE",
  "ORDERS_CANCELLED",
  "REFUNDS_CREATE",
] as const;

export function webhookUrl(): string {
  return `${SITE_URL}${WEBHOOK_PATH}`;
}

const isSchemaError = (err: unknown, field: string) =>
  err instanceof Error &&
  err.message.includes(field) &&
  /doesn't exist|isn't defined|not accepted|undefined/i.test(err.message);

type Sub = { topic: string; url: string | null };

async function listSubscriptions(): Promise<Sub[]> {
  try {
    const d = await adminFetch<{ webhookSubscriptions: { nodes: { topic: string; uri: string }[] } }>(
      /* GraphQL */ `
        query {
          webhookSubscriptions(first: 100) {
            nodes {
              topic
              uri
            }
          }
        }
      `,
      {},
    );
    return d.webhookSubscriptions.nodes.map((n) => ({ topic: n.topic, url: n.uri }));
  } catch (err) {
    if (!isSchemaError(err, "uri")) throw err;
    const d = await adminFetch<{
      webhookSubscriptions: { nodes: { topic: string; endpoint: { callbackUrl?: string } | null }[] };
    }>(
      /* GraphQL */ `
        query {
          webhookSubscriptions(first: 100) {
            nodes {
              topic
              endpoint {
                ... on WebhookHttpEndpoint {
                  callbackUrl
                }
              }
            }
          }
        }
      `,
      {},
    );
    return d.webhookSubscriptions.nodes.map((n) => ({ topic: n.topic, url: n.endpoint?.callbackUrl ?? null }));
  }
}

type CreateResult = { webhookSubscriptionCreate: { userErrors: { message: string }[] } };

async function createSubscription(topic: string, url: string): Promise<string | null> {
  let d: CreateResult;
  try {
    d = await adminFetch<CreateResult>(
      /* GraphQL */ `
        mutation ($topic: WebhookSubscriptionTopic!, $url: String!) {
          webhookSubscriptionCreate(topic: $topic, webhookSubscription: { uri: $url, format: JSON }) {
            userErrors {
              message
            }
          }
        }
      `,
      { topic, url },
    );
  } catch (err) {
    if (!isSchemaError(err, "uri")) throw err;
    d = await adminFetch<CreateResult>(
      /* GraphQL */ `
        mutation ($topic: WebhookSubscriptionTopic!, $url: URL!) {
          webhookSubscriptionCreate(topic: $topic, webhookSubscription: { callbackUrl: $url, format: JSON }) {
            userErrors {
              message
            }
          }
        }
      `,
      { topic, url },
    );
  }
  const errors = d.webhookSubscriptionCreate.userErrors;
  return errors.length ? errors.map((e) => e.message).join(", ") : null;
}

export interface ConnectReport {
  url: string;
  created: string[];
  existing: string[];
  failed: { topic: string; error: string }[];
}

export async function connectWebhookSubscriptions(): Promise<ConnectReport> {
  const url = webhookUrl();
  const have = new Set((await listSubscriptions()).filter((s) => s.url === url).map((s) => s.topic));
  const report: ConnectReport = { url, created: [], existing: [], failed: [] };
  for (const topic of SUBSCRIBED_TOPICS) {
    if (have.has(topic)) {
      report.existing.push(topic);
      continue;
    }
    try {
      const error = await createSubscription(topic, url);
      if (error) report.failed.push({ topic, error });
      else report.created.push(topic);
    } catch (err) {
      report.failed.push({ topic, error: err instanceof Error ? err.message.slice(0, 200) : "erreur inconnue" });
    }
  }
  return report;
}
