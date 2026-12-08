import "server-only";
import { db, dbConfigured } from "@/lib/db/client";
import { currentCosts, type CurrentCost } from "@/lib/db/costs";

/* ══════════════════════════════════════════════════════════════
   Coûts d'achat courants, lus dans la base interne

   Un seul point d'entrée pour tous les modules (stock, tâches,
   cockpit, finance). La base est facultative : absente ou injoignable,
   chaque module continue sans les coûts et le dit.
   ══════════════════════════════════════════════════════════════ */

export interface CostLookup {
  /** "ok" : coûts lus, saisie possible. "off" : base non configurée. "error" : base injoignable. */
  status: "ok" | "off" | "error";
  costs: Map<string, CurrentCost>;
  /** Coût unitaire en euros d'une variante, null s'il n'a jamais été saisi. */
  costOf: (variantId: string) => number | null;
  notice: string | null;
}

export const DB_OFF_NOTICE =
  "Base interne non configurée : les coûts d'achat ne peuvent pas encore être saisis. Ajouter Neon depuis Vercel (Storage) pour l'activer.";

export async function loadCostLookup(): Promise<CostLookup> {
  const empty = (status: CostLookup["status"], notice: string | null): CostLookup => ({
    status,
    costs: new Map(),
    costOf: () => null,
    notice,
  });
  if (!dbConfigured()) return empty("off", DB_OFF_NOTICE);
  try {
    const costs = await currentCosts(await db());
    return {
      status: "ok",
      costs,
      costOf: (variantId) => {
        const c = costs.get(variantId);
        return c ? c.cents / 100 : null;
      },
      notice: null,
    };
  } catch (err) {
    console.error("[internal-costs]", err);
    return empty("error", "Base interne injoignable : coûts d'achat indisponibles pour l'instant.");
  }
}
