import "server-only";
import type { CostEvent } from "@/lib/ops/cost-timeline";
import type { CostInput, CostReason } from "@/lib/ops/costs";
import type { Sql } from "./client";

/* ══════════════════════════════════════════════════════════════
   Registre des coûts d'achat (table cost_entries), en ajout seul

   Aucune fonction ici ne met à jour ni ne supprime une ligne : une
   nouvelle saisie s'ajoute et devient le coût courant. Le passé reste
   lisible tel qu'il a été saisi.
   ══════════════════════════════════════════════════════════════ */

export interface CurrentCost {
  cents: number;
  recordedAt: number;
}

/** Coût courant de chaque variante ayant au moins une saisie. */
export async function currentCosts(sql: Sql): Promise<Map<string, CurrentCost>> {
  const rows = await sql<{ variant_id: string; unit_cost_cents: number; recorded_at: Date }[]>`
    select distinct on (variant_id) variant_id, unit_cost_cents, recorded_at
    from cost_entries
    order by variant_id, recorded_at desc, id desc
  `;
  return new Map(rows.map((r) => [r.variant_id, { cents: r.unit_cost_cents, recordedAt: r.recorded_at.getTime() }]));
}

export interface CostHistoryRow {
  id: string;
  variantId: string;
  cents: number;
  reason: CostReason | "lot";
  note: string | null;
  recordedBy: string;
  recordedAt: number;
}

/** Historique complet des saisies d'une fiche, la plus récente d'abord. */
export async function costHistory(sql: Sql, productId: string): Promise<CostHistoryRow[]> {
  const rows = await sql<
    {
      id: string;
      variant_id: string;
      unit_cost_cents: number;
      reason: CostHistoryRow["reason"];
      note: string | null;
      recorded_by: string;
      recorded_at: Date;
    }[]
  >`
    select id::text, variant_id, unit_cost_cents, reason, note, recorded_by, recorded_at
    from cost_entries
    where product_id = ${productId}
    order by recorded_at desc, id desc
  `;
  return rows.map((r) => ({
    id: r.id,
    variantId: r.variant_id,
    cents: r.unit_cost_cents,
    reason: r.reason,
    note: r.note,
    recordedBy: r.recorded_by,
    recordedAt: r.recorded_at.getTime(),
  }));
}

/**
 * Ajoute les saisies dont le montant diffère du coût courant : renvoyer
 * deux fois le même formulaire ne crée pas de doublon dans l'historique.
 * Tout ou rien, dans une transaction.
 */
export async function recordCosts(
  sql: Sql,
  entries: CostInput[],
  by: string,
): Promise<{ saved: number; unchanged: number }> {
  if (entries.length === 0) return { saved: 0, unchanged: 0 };
  return sql.begin(async (tx) => {
    const ids = entries.map((e) => e.variantId);
    const current = await tx<{ variant_id: string; unit_cost_cents: number }[]>`
      select distinct on (variant_id) variant_id, unit_cost_cents
      from cost_entries
      where variant_id in ${tx(ids)}
      order by variant_id, recorded_at desc, id desc
    `;
    const now = new Map(current.map((r) => [r.variant_id, r.unit_cost_cents]));
    const fresh = entries.filter((e) => now.get(e.variantId) !== e.cents);
    if (fresh.length > 0) {
      const rows = fresh.map((e) => ({
        variant_id: e.variantId,
        product_id: e.productId,
        unit_cost_cents: e.cents,
        reason: e.reason,
        note: e.note,
        recorded_by: by,
      }));
      await tx`insert into cost_entries ${tx(rows, "variant_id", "product_id", "unit_cost_cents", "reason", "note", "recorded_by")}`;
    }
    return { saved: fresh.length, unchanged: entries.length - fresh.length };
  });
}

/** Toutes les saisies, par variante, pour dater le coût des ventes passées. */
export async function costEvents(sql: Sql): Promise<Map<string, CostEvent[]>> {
  const rows = await sql<
    { id: string; variant_id: string; unit_cost_cents: number; reason: CostEvent["reason"]; recorded_at: Date }[]
  >`
    select id::text, variant_id, unit_cost_cents, reason, recorded_at from cost_entries
  `;
  const out = new Map<string, CostEvent[]>();
  for (const r of rows) {
    const e: CostEvent = {
      seq: Number(r.id),
      cents: r.unit_cost_cents,
      reason: r.reason,
      recordedAt: r.recorded_at.getTime(),
    };
    const list = out.get(r.variant_id);
    if (list) list.push(e);
    else out.set(r.variant_id, [e]);
  }
  return out;
}
