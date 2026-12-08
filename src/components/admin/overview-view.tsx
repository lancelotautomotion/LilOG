"use client";

import Link from "next/link";
import { LCD, MONO } from "@/components/y2k/kit";
import { ConsoleShell } from "@/components/admin/console-shell";
import { SyncStatus } from "@/components/admin/period-bar";
import { fmtSpan } from "@/components/admin/period-bar";
import {
  BAD,
  BigNumber,
  Card,
  Delta,
  Label,
  Panel,
  PlasticButton,
  SectionMessage,
  Skeleton,
  fmtInt,
  fmtMoney,
} from "@/components/admin/ui";
import { usePeriodResource } from "@/components/admin/use-period-resource";
import type { Alert } from "@/lib/admin/alerts";
import type { OverviewPayload } from "@/lib/admin/overview";
import type { Metric, SectionState } from "@/lib/dashboard/types";

/* ══════════════════════════════════════════════════════════════
   01 · CEO OVERVIEW — le cockpit quotidien

   Une poignée de chiffres et ce qui demande une action. Les courbes
   et le détail restent dans leurs modules : chaque tuile y mène.
   ══════════════════════════════════════════════════════════════ */

export function CockpitTile({
  label,
  value,
  sub,
  delta,
  href,
  tone,
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  delta?: React.ReactNode;
  href?: string;
  tone?: "alert";
}) {
  const body = (
    <Card
      className={`flex h-full min-w-0 flex-col gap-1.5 transition-transform ${href ? "group-hover:-translate-y-0.5" : ""} ${
        tone === "alert" ? "!border-[#f0a8bd]" : ""
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <Label>{label}</Label>
        {delta}
      </div>
      <BigNumber className={tone === "alert" ? "!text-[#b0103f]" : ""}>{value}</BigNumber>
      {sub && <p className={`${MONO} text-[0.8125rem] leading-snug text-[#6b6785]`}>{sub}</p>}
    </Card>
  );
  return href ? (
    <Link href={href} className="group block min-w-0 rounded-xl focus-visible:outline-2 focus-visible:outline-[#7147d4]">
      {body}
    </Link>
  ) : (
    body
  );
}

function SalesTiles({ state, currency }: { state: SectionState<{ revenue: Metric; orders: Metric; aov: Metric }>; currency: string }) {
  if (state.status !== "ok") {
    return <SectionMessage tone={state.status === "unconfigured" ? "off" : "error"}>{state.message}</SectionMessage>;
  }
  const { revenue, orders, aov } = state.data;
  return (
    <>
      <CockpitTile
        label="CA du mois"
        value={fmtMoney(revenue.value, currency)}
        delta={<Delta value={revenue.value} prev={revenue.prev} size="sm" />}
        sub={<>net de remises et remboursements · préc. {fmtMoney(revenue.prev, currency)}</>}
        href="/admin/finance?range=month"
      />
      <CockpitTile
        label="Ventes du mois"
        value={fmtInt(orders.value)}
        delta={<Delta value={orders.value} prev={orders.prev} size="sm" />}
        sub={<>commandes payées · préc. {fmtInt(orders.prev)}</>}
        href="/admin/conversion?range=month"
      />
      <CockpitTile
        label="Panier moyen"
        value={fmtMoney(aov.value, currency)}
        delta={<Delta value={aov.value} prev={aov.prev} size="sm" />}
        sub={<>préc. {fmtMoney(aov.prev, currency)}</>}
        href="/admin/conversion?range=month"
      />
    </>
  );
}

export function AlertList({ alerts }: { alerts: Alert[] }) {
  if (alerts.length === 0) {
    return <p className={`${MONO} text-[0.9375rem] text-[#0d8a4f]`}>✓ Aucune alerte : tout est opérationnel.</p>;
  }
  return (
    <ul className="divide-y divide-[#ece9f5]">
      {alerts.map((a) => (
        <li key={a.key} className="flex items-start gap-2.5 py-2">
          <span aria-hidden className="pt-0.5 text-[0.875rem]">
            {a.level === "critical" ? "🔴" : "🟠"}
          </span>
          <div className="min-w-0 flex-1">
            <p className={`${MONO} text-[0.9375rem] font-bold`} style={{ color: a.level === "critical" ? BAD : "#5c4300" }}>
              <span className="sr-only">{a.level === "critical" ? "Critique : " : "Attention : "}</span>
              {a.title}
            </p>
            <p className={`${MONO} text-[0.8125rem] leading-snug text-[#4a4566]`}>{a.detail}</p>
          </div>
          <span className="shrink-0 text-[#5b2fb8]">
            <Link href={a.href} className={`${MONO} text-[0.8125rem] font-bold hover:underline`}>
              ouvrir →
            </Link>
          </span>
        </li>
      ))}
    </ul>
  );
}

export function OverviewView({ email }: { email: string }) {
  const res = usePeriodResource<OverviewPayload>("/api/admin/overview");
  const p = res.shown;
  const currency = p?.currency ?? "EUR";

  return (
    <ConsoleShell
      active="overview"
      email={email}
      status={<SyncStatus loading={res.loading} generatedAt={res.payload?.generatedAt} />}
      actions={
        <PlasticButton onClick={res.refresh} disabled={res.refreshing} title="Relire les sources sans cache">
          ↻ Actualiser
        </PlasticButton>
      }
    >
      {res.fatal && (
        <div className="space-y-2">
          <SectionMessage tone="error">{res.fatal}</SectionMessage>
          <PlasticButton onClick={res.refresh}>Réessayer</PlasticButton>
        </div>
      )}

      {p && (
        <p className={`${MONO} text-[0.875rem] text-[#2b0f6b]`}>
          <b>{p.month.label}</b> · {fmtSpan(p.month.start, p.month.end)}
          <span className="text-[#4a4566]"> · comparé à {fmtSpan(p.month.prevStart, p.month.prevEnd)}</span>
        </p>
      )}

      <section aria-label="Chiffres du mois" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {p ? (
          <SalesTiles state={p.sales} currency={currency} />
        ) : (
          Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-32" />)
        )}
      </section>

      <Panel
        title="ALERTS.SYS — Alertes prioritaires"
        icon="🚨"
        state={p ? { status: "ok", data: p.alerts } : undefined}
        loading={res.loading && !!p}
      >
        {(alerts) => <AlertList alerts={alerts} />}
      </Panel>

      <p className={`${LCD} pt-4 text-center text-[1.25rem] text-[#2b0f6b]/70`}>◆ cockpit quotidien · heure de Paris ◆</p>
    </ConsoleShell>
  );
}
