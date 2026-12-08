import "server-only";
import type { Allocation, LotInput } from "@/lib/ops/lots";
import type { Sql } from "./client";

/* ══════════════════════════════════════════════════════════════
   Lots d'achat (tables purchase_lots, purchase_lot_items)

   Créer un lot, c'est, dans une seule transaction : le lot, ses pièces,
   et une saisie de coût (motif « lot ») par pièce. Rien n'est modifié
   ni supprimé ensuite.
   ══════════════════════════════════════════════════════════════ */

export interface LotRow {
  id: string;
  label: string;
  supplier: string | null;
  purchasedOn: string;
  totalCents: number;
  feesCents: number;
  allocation: Allocation;
  note: string | null;
  createdBy: string;
  createdAt: number;
  items: { variantId: string; productId: string; allocatedCents: number }[];
}

export async function listLots(sql: Sql): Promise<LotRow[]> {
  const lots = await sql<
    {
      id: string;
      label: string;
      supplier: string | null;
      purchased_on: string;
      total_cents: number;
      fees_cents: number;
      allocation: Allocation;
      note: string | null;
      created_by: string;
      created_at: Date;
    }[]
  >`
    select id::text, label, supplier, to_char(purchased_on, 'YYYY-MM-DD') as purchased_on, total_cents, fees_cents,
           allocation, note, created_by, created_at
    from purchase_lots
    order by purchased_on desc, id desc
  `;
  const items = await sql<{ lot_id: string; variant_id: string; product_id: string; allocated_cents: number }[]>`
    select lot_id::text, variant_id, product_id, allocated_cents from purchase_lot_items
  `;
  const byLot = new Map<string, LotRow["items"]>();
  for (const i of items) {
    const list = byLot.get(i.lot_id) ?? [];
    list.push({ variantId: i.variant_id, productId: i.product_id, allocatedCents: i.allocated_cents });
    byLot.set(i.lot_id, list);
  }
  return lots.map((l) => ({
    id: l.id,
    label: l.label,
    supplier: l.supplier,
    purchasedOn: l.purchased_on,
    totalCents: l.total_cents,
    feesCents: l.fees_cents,
    allocation: l.allocation,
    note: l.note,
    createdBy: l.created_by,
    createdAt: l.created_at.getTime(),
    items: byLot.get(l.id) ?? [],
  }));
}

export class LotConflictError extends Error {
  constructor(readonly variantIds: string[]) {
    super("Pièce déjà rattachée à un lot.");
  }
}

/** Crée le lot ; `parts` : coût alloué (centimes) par variante, déjà calculé. */
export async function createLot(sql: Sql, lot: LotInput, parts: Map<string, number>, by: string): Promise<string> {
  return sql.begin(async (tx) => {
    const ids = lot.items.map((i) => i.variantId);
    const taken = await tx<{ variant_id: string }[]>`
      select variant_id from purchase_lot_items where variant_id in ${tx(ids)}
    `;
    if (taken.length > 0) throw new LotConflictError(taken.map((t) => t.variant_id));

    const [{ id }] = await tx<{ id: string }[]>`
      insert into purchase_lots (label, supplier, purchased_on, total_cents, fees_cents, allocation, note, created_by)
      values (${lot.label}, ${lot.supplier}, ${lot.purchasedOn}, ${lot.totalCents}, ${lot.feesCents}, ${lot.allocation},
              ${lot.note}, ${by})
      returning id::text
    `;
    const items = lot.items.map((i) => ({
      lot_id: id,
      variant_id: i.variantId,
      product_id: i.productId,
      allocated_cents: parts.get(i.variantId) as number,
    }));
    await tx`insert into purchase_lot_items ${tx(items, "lot_id", "variant_id", "product_id", "allocated_cents")}`;
    const entries = items.map((i) => ({
      variant_id: i.variant_id,
      product_id: i.product_id,
      unit_cost_cents: i.allocated_cents,
      reason: "lot",
      lot_id: id,
      note: `Lot « ${lot.label} »`.slice(0, 200),
      recorded_by: by,
    }));
    await tx`insert into cost_entries ${tx(entries, "variant_id", "product_id", "unit_cost_cents", "reason", "lot_id", "note", "recorded_by")}`;
    return id;
  });
}
