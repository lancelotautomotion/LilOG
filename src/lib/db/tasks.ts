import "server-only";
import { randomUUID } from "node:crypto";
import {
  isEmptyPlan,
  reconcile,
  type AutoTaskRecord,
  type Issue,
  type ManualTaskInput,
  type ReconcilePlan,
  type TaskStatus,
} from "@/lib/ops/tasks";
import type { Sql } from "./client";

/* ══════════════════════════════════════════════════════════════
   Tâches (table tasks)

   Les tâches automatiques suivent les signalements des règles
   (`@/lib/ops/tasks`) : le rapprochement crée, ferme et rouvre, sous
   verrou, et n'écrit rien quand rien n'a changé. Aucune ligne n'est
   supprimée.
   ══════════════════════════════════════════════════════════════ */

/** Verrou consultatif du rapprochement des tâches (valeur arbitraire, fixe). */
const TASKS_LOCK = 73_104_243;
export const AUTO = "auto";

async function autoRecords(sql: Sql): Promise<AutoTaskRecord[]> {
  return sql<AutoTaskRecord[]>`select key, status from tasks where kind = 'auto'`;
}

/** Aligne les tâches automatiques sur les signalements ; renvoie ce qui a été écrit. */
export async function syncAutoTasks(
  sql: Sql,
  issues: readonly Issue[],
  evaluated?: ReadonlySet<string>,
): Promise<ReconcilePlan> {
  /* Lecture sans verrou d'abord : le cas courant (rien de neuf) n'ouvre
     aucune transaction d'écriture. */
  if (isEmptyPlan(reconcile(await autoRecords(sql), issues, evaluated))) return { create: [], reopen: [], resolve: [] };

  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(${TASKS_LOCK})`;
    const plan = reconcile(await autoRecords(tx as unknown as Sql), issues, evaluated);
    if (plan.create.length > 0) {
      const rows = plan.create.map((i) => ({
        key: i.key,
        kind: "auto",
        rule: i.rule,
        product_id: i.productId,
        variant_id: i.variantId,
        title: (i.variant ? `${i.title} · ${i.variant}` : i.title).slice(0, 300),
        detail: i.detail,
        priority: i.priority,
        created_by: AUTO,
      }));
      /* Par paquets : une requête reste sous la limite de paramètres. */
      for (let k = 0; k < rows.length; k += 500) {
        await tx`insert into tasks ${tx(rows.slice(k, k + 500), "key", "kind", "rule", "product_id", "variant_id", "title", "detail", "priority", "created_by")}
                 on conflict (key) do nothing`;
      }
    }
    if (plan.reopen.length > 0) {
      await tx`update tasks set status = 'open', resolved_by = null, resolved_at = null, reopened = reopened + 1
               where kind = 'auto' and status = 'done' and key in ${tx(plan.reopen)}`;
    }
    if (plan.resolve.length > 0) {
      await tx`update tasks set status = 'done', resolved_by = ${AUTO}, resolved_at = now()
               where kind = 'auto' and status = 'open' and key in ${tx(plan.resolve)}`;
    }
    return plan;
  });
}

export interface TaskRow {
  id: string;
  key: string;
  kind: "auto" | "manual";
  rule: string | null;
  productId: string | null;
  variantId: string | null;
  title: string;
  detail: string | null;
  priority: 1 | 2 | 3;
  dueOn: string | null;
  status: TaskStatus;
  createdBy: string;
  createdAt: number;
  resolvedBy: string | null;
  resolvedAt: number | null;
  reopened: number;
}

type RawTask = {
  id: string;
  key: string;
  kind: "auto" | "manual";
  rule: string | null;
  product_id: string | null;
  variant_id: string | null;
  title: string;
  detail: string | null;
  priority: number;
  due_on: string | null;
  status: TaskStatus;
  created_by: string;
  created_at: Date;
  resolved_by: string | null;
  resolved_at: Date | null;
  reopened: number;
};

const toRow = (r: RawTask): TaskRow => ({
  id: r.id,
  key: r.key,
  kind: r.kind,
  rule: r.rule,
  productId: r.product_id,
  variantId: r.variant_id,
  title: r.title,
  detail: r.detail,
  priority: Math.min(3, Math.max(1, r.priority)) as 1 | 2 | 3,
  dueOn: r.due_on,
  status: r.status,
  createdBy: r.created_by,
  createdAt: r.created_at.getTime(),
  resolvedBy: r.resolved_by,
  resolvedAt: r.resolved_at ? r.resolved_at.getTime() : null,
  reopened: r.reopened,
});

/** Tâches ouvertes ou ignorées, et celles fermées depuis `since`. */
export async function listTasks(sql: Sql, since: number): Promise<TaskRow[]> {
  const rows = await sql<RawTask[]>`
    select id::text, key, kind, rule, product_id, variant_id, title, detail, priority,
           to_char(due_on, 'YYYY-MM-DD') as due_on, status, created_by, created_at, resolved_by, resolved_at, reopened
    from tasks
    where status in ('open', 'dismissed') or resolved_at >= ${new Date(since)}
    order by created_at desc, id desc
  `;
  return rows.map(toRow);
}

export async function createManualTask(sql: Sql, t: ManualTaskInput, by: string): Promise<string> {
  const [{ id }] = await sql<{ id: string }[]>`
    insert into tasks (key, kind, title, detail, priority, due_on, created_by)
    values (${`manual:${randomUUID()}`}, 'manual', ${t.title}, ${t.detail}, ${t.priority}, ${t.dueOn}, ${by})
    returning id::text
  `;
  return id;
}

/**
 * Change l'état d'une tâche. Une tâche automatique ne se ferme pas à la
 * main (elle se ferme quand la donnée est corrigée) : on peut seulement
 * l'ignorer ou la reprendre.
 */
export async function setTaskStatus(sql: Sql, id: string, status: TaskStatus, by: string): Promise<boolean> {
  const closing = status !== "open";
  const rows = await sql`
    update tasks set
      status = ${status},
      resolved_by = ${closing ? by : null},
      resolved_at = ${closing ? sql`now()` : null}
    where id = ${id}
      and status <> ${status}
      and (kind = 'manual' or ${status} in ('open', 'dismissed'))
    returning id
  `;
  return rows.length > 0;
}
