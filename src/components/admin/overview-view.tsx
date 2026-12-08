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
  fmtPct,
  GOOD,
} from "@/components/admin/ui";
import { usePeriodResource } from "@/components/admin/use-period-resource";
import type { Alert } from "@/lib/admin/alerts";
import type { MonthSales, OverviewPayload, TasksSummary } from "@/lib/admin/overview";
import type { SectionState } from "@/lib/dashboard/types";
import type { Priority } from "@/lib/ops/tasks";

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

function SalesTiles({ state, currency }: { state: SectionState<MonthSales>; currency: string }) {
  if (state.status !== "ok") {
    return (
      <div className="col-span-full">
        <SectionMessage tone={state.status === "unconfigured" ? "off" : "error"}>{state.message}</SectionMessage>
      </div>
    );
  }
  const { revenue, orders, aov, margin } = state.data;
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
        label="Marge réalisée"
        value={margin ? fmtMoney(margin.value, currency) : "—"}
        delta={margin ? <Delta value={margin.value} prev={margin.prev} size="sm" /> : undefined}
        sub={
          margin ? (
            <>coût d&apos;achat connu sur {fmtPct(margin.coverage)} du CA</>
          ) : (
            <>dès que des coûts d&apos;achat sont saisis</>
          )
        }
        href="/admin/finance?range=month"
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

function StockTiles({ p, currency }: { p: OverviewPayload; currency: string }) {
  const m = (v: number | null) => fmtMoney(v, currency);
  const st = p.stock;
  const dm = p.dormant;
  return (
    <>
      {st.status !== "ok" ? (
        <div className="col-span-2 xl:col-span-3">
          <SectionMessage tone={st.status === "unconfigured" ? "off" : "error"}>{st.message}</SectionMessage>
        </div>
      ) : (
        <>
          <CockpitTile
            label="Pièces en stock"
            value={fmtInt(st.data.pieces)}
            sub={<>{fmtInt(st.data.references)} références en vente</>}
            href="/admin/stock"
          />
          <CockpitTile
            label="Valeur d'achat"
            value={st.data.costedPieces > 0 ? m(st.data.acquisitionValue) : "—"}
            tone={st.data.missingCostPieces > 0 && st.data.costEntry ? "alert" : undefined}
            sub={
              st.data.costedPieces > 0 ? (
                <>
                  coût connu pour {fmtPct(st.data.costCoverage)} des pièces
                  {st.data.missingCostPieces > 0 && <> · {fmtInt(st.data.missingCostPieces)} à saisir</>}
                </>
              ) : (
                <>aucun coût d&apos;achat saisi</>
              )
            }
            href={st.data.missingCostPieces > 0 ? "/admin/stock?state=stock&cost=missing" : "/admin/finance?range=month"}
          />
          <CockpitTile
            label="Valeur commerciale"
            value={m(st.data.commercialValue)}
            sub={
              st.data.potentialMargin !== null ? (
                <>marge potentielle {m(st.data.potentialMargin)} sur les pièces au coût connu</>
              ) : (
                <>prix de vente affichés</>
              )
            }
            href="/admin/stock"
          />
        </>
      )}
      {dm.status !== "ok" ? (
        <SectionMessage tone={dm.status === "unconfigured" ? "off" : "error"}>{dm.message}</SectionMessage>
      ) : (
        <CockpitTile
          label="Stock dormant"
          value={fmtInt(dm.data.references)}
          tone={dm.data.references > 0 ? "alert" : undefined}
          sub={
            dm.data.references > 0 ? (
              <>
                fiches sans vente depuis 30 j · {m(dm.data.commercialValue)} au prix
                {dm.data.costedReferences > 0 && <> · {m(dm.data.costValue)} au coût</>}
              </>
            ) : (
              <span style={{ color: GOOD }}>✓ tout le stock tourne</span>
            )
          }
          href="/admin/catalogue?range=30d"
        />
      )}
    </>
  );
}

const PRIORITY_ICON: Record<Priority, string> = { 1: "🔴", 2: "🟠", 3: "⚪" };

function TasksBox({ t }: { t: TasksSummary }) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <BigNumber>{fmtInt(t.open)}</BigNumber>
        <p className={`${MONO} text-[0.875rem] text-[#4a4566]`}>
          tâche{t.open > 1 ? "s" : ""} à faire
          {t.urgent > 0 && (
            <>
              {" "}
              · <b style={{ color: BAD }}>{fmtInt(t.urgent)} urgente{t.urgent > 1 ? "s" : ""}</b>
            </>
          )}{" "}
          · {fmtInt(t.products)} fiche{t.products > 1 ? "s" : ""} concernée{t.products > 1 ? "s" : ""}
          {t.manual > 0 && <> · {fmtInt(t.manual)} manuelle(s)</>}
        </p>
      </div>
      {t.groups.length === 0 ? (
        <p className={`${MONO} text-[0.9375rem]`} style={{ color: GOOD }}>
          ✓ Toutes les fiches vérifiées sont complètes.
        </p>
      ) : (
        <ul className="divide-y divide-[#ece9f5]">
          {t.groups.map((g) => (
            <li key={g.rule} className="flex items-center gap-2 py-1.5">
              <span aria-hidden>{PRIORITY_ICON[g.priority]}</span>
              <p className={`${MONO} min-w-0 flex-1 text-[0.9375rem] text-[#1e1640]`}>
                <b>{g.label}</b> — à faire sur <b>{fmtInt(g.count)}</b> article{g.count > 1 ? "s" : ""}
              </p>
            </li>
          ))}
        </ul>
      )}
      <p className="text-[#5b2fb8]">
        <Link href="/admin/taches" className={`${MONO} text-[0.875rem] font-bold hover:underline`}>
          Ouvrir le Task Manager →
        </Link>
      </p>
    </div>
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

      <section aria-label="Ventes du mois" className="grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-4">
        {p ? (
          <SalesTiles state={p.sales} currency={currency} />
        ) : (
          Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-32" />)
        )}
      </section>

      <section aria-label="Stock" className="grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-4">
        {p ? (
          <StockTiles p={p} currency={currency} />
        ) : (
          Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-32" />)
        )}
      </section>

      <div className="grid gap-6 xl:grid-cols-2">
        <Panel title="TODO.EXE — Tâches" icon="✅" state={p?.tasks} loading={res.loading && !!p}>
          {(t) => <TasksBox t={t} />}
        </Panel>
        <Panel
          title="ALERTS.SYS — Alertes prioritaires"
          icon="🚨"
          state={p ? { status: "ok", data: p.alerts } : undefined}
          loading={res.loading && !!p}
        >
          {(alerts) => <AlertList alerts={alerts} />}
        </Panel>
      </div>

      <p className={`${LCD} pt-4 text-center text-[1.25rem] text-[#2b0f6b]/70`}>◆ cockpit quotidien · heure de Paris ◆</p>
    </ConsoleShell>
  );
}
