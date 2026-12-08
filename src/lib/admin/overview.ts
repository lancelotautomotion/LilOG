import "server-only";
import { healthAlerts, sortAlerts, type Alert } from "@/lib/admin/alerts";
import { buildStock } from "@/lib/admin/stock";
import { buildTasks } from "@/lib/admin/tasks";
import { buildDashboard } from "@/lib/dashboard/build";
import { resolvePeriod } from "@/lib/dashboard/periods";
import type { Metric, PeriodInfo, SectionState } from "@/lib/dashboard/types";
import type { DormantPiece } from "@/lib/ops/dormant";
import { summarize, type StockSummary } from "@/lib/ops/inventory";
import type { Priority, RuleId } from "@/lib/ops/tasks";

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
  /** Marge brute réalisée (moteur Finance), null sans aucun coût saisi. */
  margin: (Metric & { coverage: number }) | null;
}

export interface DormantSummary {
  references: number;
  units: number;
  commercialValue: number;
  costValue: number;
  costedReferences: number;
  top: DormantPiece[];
}

export interface TasksSummary {
  open: number;
  urgent: number;
  products: number;
  groups: { rule: RuleId; label: string; count: number; priority: Priority }[];
  manual: number;
}

export interface OverviewPayload {
  generatedAt: number;
  currency: string;
  month: Pick<PeriodInfo, "label" | "start" | "end" | "prevStart" | "prevEnd">;
  sales: SectionState<MonthSales>;
  stock: SectionState<StockSummary & { costEntry: boolean }>;
  dormant: SectionState<DormantSummary>;
  tasks: SectionState<TasksSummary>;
  alerts: Alert[];
}

export async function buildOverview(fresh = false): Promise<OverviewPayload> {
  const period = resolvePeriod({ key: "month" });
  if (!period) throw new Error("Période du mois introuvable");
  /* Le tableau de bord relit Shopify (sans cache si demandé) ; stock et
     tâches lisent ensuite le même catalogue, tout juste mis en cache. */
  const dash = await buildDashboard(period, fresh, new Set(["kpis", "health", "products"]));
  const [stockR, tasksR] = await Promise.allSettled([buildStock(false), buildTasks(false)]);

  const k = dash.kpis;
  const sales: SectionState<MonthSales> =
    !k || k.status !== "ok"
      ? (k ?? { status: "error", message: "Indicateurs indisponibles." })
      : {
          status: "ok",
          data: { revenue: k.data.netRevenue, orders: k.data.orders, aov: k.data.aov, margin: k.data.margin },
        };

  let stock: OverviewPayload["stock"];
  if (stockR.status === "rejected") stock = { status: "error", message: "Stock indisponible pour l'instant." };
  else if (stockR.value.status !== "ok") {
    stock = { status: stockR.value.status, message: stockR.value.message ?? "Stock indisponible." };
  } else stock = { status: "ok", data: { ...summarize(stockR.value.lines), costEntry: stockR.value.costEntry } };

  const pr = dash.products;
  const dormant: OverviewPayload["dormant"] =
    !pr || pr.status !== "ok"
      ? (pr ?? { status: "error", message: "Radar indisponible." })
      : {
          status: "ok",
          data: {
            references: pr.data.radar.dormant.references,
            units: pr.data.radar.dormant.units,
            commercialValue: pr.data.radar.dormant.commercialValue,
            costValue: pr.data.radar.dormant.costValue,
            costedReferences: pr.data.radar.dormant.costedReferences,
            top: pr.data.radar.dormant.pieces.slice(0, 3),
          },
        };

  let tasks: OverviewPayload["tasks"];
  const alerts = healthAlerts(dash.health, dash.notices);
  if (tasksR.status === "rejected") {
    console.error("[overview/tasks]", tasksR.reason);
    tasks = { status: "error", message: "Tâches indisponibles pour l'instant." };
  } else {
    const t = tasksR.value;
    tasks = {
      status: "ok",
      data: {
        open: t.stats.open,
        urgent: t.stats.urgent,
        products: t.stats.products,
        groups: t.groups.slice(0, 4).map((g) => ({
          rule: g.rule,
          label: g.label,
          count: g.items.length,
          priority: Math.min(...g.items.map((i) => i.priority)) as Priority,
        })),
        manual: t.manual.length,
      },
    };
    /* Alertes techniques du module Tâches, sans doublon avec la santé. */
    const seen = new Set(alerts.map((a) => a.detail));
    for (const a of t.alerts) if (!seen.has(a.detail)) alerts.push({ ...a, key: `tasks:${a.key}` });
  }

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
    stock,
    dormant,
    tasks,
    alerts: sortAlerts(alerts),
  };
}
