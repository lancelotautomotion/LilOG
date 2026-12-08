"use client";

import { LCD } from "@/components/y2k/kit";
import { ConsoleShell } from "@/components/admin/console-shell";
import { LiveMonitor } from "@/components/admin/live-monitor";
import { Notices, PeriodBar, SyncStatus, usePeriodState } from "@/components/admin/period-bar";
import {
  AcquisitionSection,
  CartSection,
  CustomersSection,
  FunnelSection,
  HealthSection,
  KpiSection,
  ProductsSection,
  RadarSection,
} from "@/components/admin/sections";
import { PlasticButton, SectionMessage } from "@/components/admin/ui";
import { usePeriodResource } from "@/components/admin/use-period-resource";
import type { ModuleKey } from "@/lib/admin/modules";
import type { RangeQuery } from "@/lib/dashboard/range-query";
import type { DashboardPayload, SectionKey } from "@/lib/dashboard/types";

/* ══════════════════════════════════════════════════════════════
   Modules analytiques de CEO_CONSOLE.EXE (04, 05, 07, 08)

   Les fenêtres d'origine du tableau de bord, réparties par module,
   sans changement de calcul. Chaque module ne demande à l'API que les
   sections qu'il affiche : une page Clientes n'interroge ni Redis ni
   les paniers abandonnés.
   ══════════════════════════════════════════════════════════════ */

export type AnalyticsView = Extract<ModuleKey, "catalogue" | "conversion" | "customers" | "health">;

const VIEW_SECTIONS: Record<AnalyticsView, SectionKey[]> = {
  conversion: ["kpis", "funnel", "cart", "acquisition"],
  catalogue: ["products"],
  customers: ["customers"],
  health: ["health"],
};

export function CeoDashboard({
  view,
  initial,
  email,
  today,
  defaultFrom,
}: {
  view: AnalyticsView;
  initial: RangeQuery;
  email: string;
  /** Date du jour à Paris, calculée par le serveur (AAAA-MM-JJ). */
  today: string;
  defaultFrom: string;
}) {
  const { range, choose, query } = usePeriodState(initial);
  const res = usePeriodResource<DashboardPayload>(
    `/api/admin/dashboard?${query}&sections=${VIEW_SECTIONS[view].join(",")}`,
  );
  const { payload, shown } = res;
  const loading = res.loading && !!shown;
  const currency = payload?.currency ?? "EUR";

  return (
    <ConsoleShell
      active={view}
      email={email}
      query={query}
      status={<SyncStatus loading={res.loading} generatedAt={payload?.generatedAt} />}
      actions={
        <PlasticButton onClick={res.refresh} disabled={res.refreshing} title="Relire Shopify sans cache">
          ↻ Actualiser
        </PlasticButton>
      }
    >
      <PeriodBar range={range} onChoose={choose} today={today} defaultFrom={defaultFrom} span={payload?.period} />
      <Notices notices={payload?.notices} />

      {res.fatal && (
        <div className="space-y-2">
          <SectionMessage tone="error">{res.fatal}</SectionMessage>
          <PlasticButton onClick={res.refresh}>Réessayer</PlasticButton>
        </div>
      )}

      {view === "conversion" && (
        <>
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(300px,380px)_minmax(0,1fr)]">
            <LiveMonitor />
            <KpiSection state={shown?.kpis} loading={loading} currency={currency} />
          </div>
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <FunnelSection state={shown?.funnel} loading={loading} />
            <CartSection state={shown?.cart} loading={loading} currency={currency} />
          </div>
          <AcquisitionSection state={shown?.acquisition} loading={loading} currency={currency} />
        </>
      )}

      {view === "catalogue" && (
        <div className="grid grid-cols-1 gap-6 2xl:grid-cols-2">
          <ProductsSection state={shown?.products} loading={loading} currency={currency} />
          <RadarSection state={shown?.products} loading={loading} currency={currency} />
        </div>
      )}

      {view === "customers" && <CustomersSection state={shown?.customers} loading={loading} currency={currency} />}

      {view === "health" && <HealthSection health={shown?.health} loading={loading} currency={currency} />}

      <p className={`${LCD} pt-4 text-center text-[1.25rem] text-[#2b0f6b]/70`}>
        ◆ données réelles · Shopify Admin + mesure first-party · heure de Paris ◆
      </p>
    </ConsoleShell>
  );
}
