import "server-only";
import { healthAlerts, type Alert } from "@/lib/admin/alerts";
import { buildDashboard } from "@/lib/dashboard/build";
import { resolvePeriod } from "@/lib/dashboard/periods";
import type { Metric, PeriodInfo, SectionState } from "@/lib/dashboard/types";

/* ══════════════════════════════════════════════════════════════
   OVERVIEW.EXE — le cockpit quotidien (module 01)

   Rassemble les quelques chiffres qui comptent chaque matin, calculés
   par les modules qui en ont la charge : le cockpit ne refait aucun
   calcul, il les lit. Le mois en cours se compare au début du mois
   précédent, arrêté au même jour et à la même heure.
   ══════════════════════════════════════════════════════════════ */

export interface MonthSales {
  /** CA net TTC : remises et remboursements déduits. */
  revenue: Metric;
  orders: Metric;
  aov: Metric;
}

export interface OverviewPayload {
  generatedAt: number;
  currency: string;
  month: Pick<PeriodInfo, "label" | "start" | "end" | "prevStart" | "prevEnd">;
  sales: SectionState<MonthSales>;
  alerts: Alert[];
}

export async function buildOverview(fresh = false): Promise<OverviewPayload> {
  const period = resolvePeriod({ key: "month" });
  if (!period) throw new Error("Période du mois introuvable");
  const dash = await buildDashboard(period, fresh, new Set(["kpis", "health"]));

  const k = dash.kpis;
  const sales: SectionState<MonthSales> =
    !k || k.status !== "ok"
      ? (k ?? { status: "error", message: "Indicateurs indisponibles." })
      : { status: "ok", data: { revenue: k.data.netRevenue, orders: k.data.orders, aov: k.data.aov } };

  return {
    generatedAt: dash.generatedAt,
    currency: dash.currency,
    month: {
      label: period.label,
      start: period.start,
      end: period.end,
      prevStart: period.prevStart,
      prevEnd: period.prevEnd,
    },
    sales,
    alerts: healthAlerts(dash.health, dash.notices),
  };
}
