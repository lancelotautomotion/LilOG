import "server-only";
import type { ChangeScope, RejectReason, WebhookMeta, WebhookStats } from "@/lib/ops/webhooks";
import type { Sql } from "./client";

/* ══════════════════════════════════════════════════════════════
   Webhooks et état de synchronisation (tables webhook_events,
   sync_state). Voir `@/lib/ops/webhooks` pour les règles.
   ══════════════════════════════════════════════════════════════ */

export type WebhookStatus = "pending" | "processing" | "done" | "failed" | "ignored";

/** Enregistre un événement ; false s'il l'était déjà (livraison répétée). */
export async function recordWebhook(
  sql: Sql,
  e: WebhookMeta & { resourceId: string | null; status: WebhookStatus },
): Promise<boolean> {
  const rows = await sql`
    insert into webhook_events (event_id, topic, resource_id, triggered_at, status)
    values (${e.eventId}, ${e.topic}, ${e.resourceId}, ${e.triggeredAt === null ? null : new Date(e.triggeredAt)}, ${e.status})
    on conflict (event_id) do nothing
    returning event_id`;
  return rows.length > 0;
}

/** Signale un changement Shopify : les caches antérieurs à `at` sont périmés. */
export async function markChanged(sql: Sql, scopes: readonly ChangeScope[], at: Date): Promise<void> {
  for (const scope of scopes) {
    await sql`
      insert into sync_state (scope, changed_at) values (${scope}, ${at})
      on conflict (scope) do update set changed_at = greatest(sync_state.changed_at, excluded.changed_at)`;
  }
}

/** Dernier changement signalé, par périmètre (0 : aucun). */
export async function readChangeFloors(sql: Sql): Promise<Record<ChangeScope, number>> {
  const rows = await sql<{ scope: ChangeScope; changed_at: Date }[]>`select scope, changed_at from sync_state`;
  const out: Record<ChangeScope, number> = { catalogue: 0, orders: 0 };
  for (const r of rows) out[r.scope] = r.changed_at.getTime();
  return out;
}

/**
 * Prend en charge les événements en attente (et ceux restés « en cours »
 * plus de 5 minutes : instance interrompue). Une instance qui ne trouve
 * rien sait qu'une autre s'en occupe, avec une lecture postérieure.
 */
export async function claimPendingEvents(sql: Sql): Promise<string[]> {
  const rows = await sql<{ event_id: string }[]>`
    update webhook_events set status = 'processing', processed_at = now()
    where status = 'pending' or (status = 'processing' and processed_at < now() - interval '5 minutes')
    returning event_id`;
  return rows.map((r) => r.event_id);
}

export async function finishEvents(
  sql: Sql,
  ids: readonly string[],
  status: "done" | "failed",
  detail: string | null,
): Promise<void> {
  for (let k = 0; k < ids.length; k += 500) {
    await sql`
      update webhook_events set status = ${status}, detail = ${detail ? detail.slice(0, 300) : null}, processed_at = now()
      where event_id in ${sql(ids.slice(k, k + 500))}`;
  }
}

/** Note une livraison refusée (motif, sujet annoncé) ; rien d'autre n'est gardé. */
export async function recordRejection(
  sql: Sql,
  reason: RejectReason,
  topic: string | null,
  at: Date,
  detail: string | null = null,
): Promise<void> {
  const d = detail ? detail.slice(0, 200) : null;
  await sql`
    insert into webhook_rejections (reason, total, last_at, last_topic, detail)
    values (${reason}, 1, ${at}, ${topic}, ${d})
    on conflict (reason) do update set total = webhook_rejections.total + 1,
      last_at = greatest(webhook_rejections.last_at, excluded.last_at), last_topic = excluded.last_topic,
      detail = excluded.detail`;
}

export async function webhookStats(sql: Sql): Promise<WebhookStats> {
  const [row] = await sql<
    {
      day: number;
      failed: number;
      stuck: number;
      last_failure: string | null;
      last_at: Date | null;
      last_topic: string | null;
    }[]
  >`
    with recent as (select * from webhook_events where received_at > now() - interval '24 hours'),
    last as (select topic, received_at from webhook_events order by received_at desc limit 1)
    select
      (select count(*)::int from recent) as day,
      (select count(*)::int from recent where status = 'failed') as failed,
      (select count(*)::int from recent
        where status in ('pending', 'processing') and received_at < now() - interval '10 minutes') as stuck,
      (select detail from recent where status = 'failed' order by received_at desc limit 1) as last_failure,
      (select received_at from last) as last_at,
      (select topic from last) as last_topic`;
  const [rej] = await sql<{ reason: RejectReason; last_at: Date; last_topic: string | null; detail: string | null }[]>`
    select reason, last_at, last_topic, detail from webhook_rejections order by last_at desc limit 1`;
  return {
    day: row.day,
    failed: row.failed,
    stuck: row.stuck,
    lastFailure: row.last_failure,
    lastAt: row.last_at ? row.last_at.getTime() : null,
    lastTopic: row.last_topic,
    rejected: rej
      ? { reason: rej.reason, at: rej.last_at.getTime(), topic: rej.last_topic, detail: rej.detail }
      : null,
  };
}
