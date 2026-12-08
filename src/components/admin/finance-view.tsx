"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { MONO, PINK } from "@/components/y2k/kit";
import { ConsoleShell } from "@/components/admin/console-shell";
import { LotForm } from "@/components/admin/lot-form";
import { CockpitTile } from "@/components/admin/overview-view";
import { Notices, PeriodBar, SyncStatus, usePeriodState } from "@/components/admin/period-bar";
import { KpiTile } from "@/components/admin/sections";
import {
  BAD,
  Bar,
  GOOD,
  Panel,
  PlasticButton,
  SectionMessage,
  Skeleton,
  fmtDateTime,
  fmtInt,
  fmtMoney,
  fmtPct,
} from "@/components/admin/ui";
import { usePeriodResource } from "@/components/admin/use-period-resource";
import type { CategoryFinance, FinancePayload, LotView, UncostedSale } from "@/lib/admin/finance";
import type { RangeQuery } from "@/lib/dashboard/range-query";
import type { SectionState } from "@/lib/dashboard/types";
import { ALLOCATION_LABELS } from "@/lib/ops/lots";

/* ══════════════════════════════════════════════════════════════
   03 · FINANCE & PROFITABILITY

   Du résultat de la période au capital qui dort en stock :
   1. compte de résultat des ventes (CA HT, coût des ventes, marge) ;
   2. capital immobilisé et ancienneté du stock ;
   3. rentabilité par rayon ;
   4. investissement de la période et ventes à valoriser ;
   5. lots d'achat, et création d'un lot.
   Chaque montant vient du moteur `@/lib/ops/finance` : ce qui n'est
   pas connu (coût jamais saisi) est dit, jamais remplacé par 0.
   ══════════════════════════════════════════════════════════════ */

const TH = "px-2 py-2 text-[0.75rem] tracking-[0.08em] text-[#5b2fb8] uppercase";
const TD = "px-2 py-1.5 whitespace-nowrap tabular-nums";

const ok = <T,>(p: FinancePayload | undefined, data: (p: FinancePayload) => T): SectionState<T> | undefined =>
  p ? { status: "ok", data: data(p) } : undefined;

const days = (n: number | null) => (n === null ? "—" : `${fmtInt(n)} j`);

/* ── 1. Compte de résultat ───────────────────────────────────────────── */

function PnL({ p }: { p: FinancePayload }) {
  const c = p.currency;
  const s = p.sales;
  const ps = p.prevSales;
  const money = (v: number | null) => fmtMoney(v, c);
  const franchise = p.regime.kind === "franchise";
  const noCosts = s.margin === null;
  return (
    <div className="space-y-3">
      <p className={`${MONO} text-[0.875rem] text-[#2b0f6b]`}>
        <span style={{ color: PINK }}>▶</span> Régime de TVA : <b>{p.regime.label}</b>
        {franchise && <span className="text-[#4a4566]"> · pas de TVA collectée : HT = TTC</span>}
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <KpiTile
          label="CA HT"
          metric={p.revenue}
          format={money}
          color="#7147d4"
          sub={
            franchise ? (
              <>remises et remboursements déduits · préc. {money(p.revenue.prev)}</>
            ) : (
              <>
                TTC {money(s.revenueTtc)} · TVA {money(s.vat)}
              </>
            )
          }
        />
        <KpiTile
          label="Marge brute"
          metric={p.margin}
          format={money}
          color="#0b7a75"
          sub={
            noCosts ? (
              <>calculée dès qu&apos;une pièce vendue a un coût d&apos;achat</>
            ) : (
              <>
                {fmtPct(s.marginRate)} du CA HT · coût connu sur {fmtPct(s.costCoverage)} du CA
              </>
            )
          }
        />
        <KpiTile
          label="Taux de marge"
          metric={{ value: s.marginRate, prev: ps.marginRate, series: [], prevSeries: [] }}
          format={(v) => fmtPct(v)}
          mode="points"
          sub={<>marge ÷ CA HT des ventes au coût connu · préc. {fmtPct(ps.marginRate)}</>}
        />
        <CockpitTile
          label="Coût des ventes"
          value={noCosts && s.cogs === 0 ? "—" : fmtMoney(s.cogs, c)}
          sub={
            <>
              coût d&apos;achat des pièces vendues (COGS) · préc. {fmtMoney(ps.cogs, c)}
              {s.backfilledLines > 0 && <> · {fmtInt(s.backfilledLines)} coût(s) saisi(s) après la vente</>}
            </>
          }
        />
        <KpiTile
          label="Pièces vendues"
          metric={{ value: s.pieces, prev: ps.pieces, series: [], prevSeries: [] }}
          format={(v) => fmtInt(v)}
          sub={
            <>
              délai médian : {days(s.medianDaysToSell)} en ligne
              {s.returned > 0 && (
                <>
                  {" "}
                  · {fmtInt(s.returned)} retour{s.returned > 1 ? "s" : ""}
                </>
              )}
            </>
          }
        />
        <CockpitTile
          label="Ventes sans coût"
          value={fmtInt(s.uncostedLines)}
          tone={s.uncostedLines > 0 ? "alert" : undefined}
          href={s.uncostedLines > 0 ? "#a-valoriser" : undefined}
          sub={
            s.uncostedLines > 0 ? (
              <>{fmtMoney(s.uncostedRevenue, c)} de CA hors marge · saisir leur coût →</>
            ) : s.pieces > 0 ? (
              <span style={{ color: GOOD }}>✓ toutes les ventes ont un coût d&apos;achat</span>
            ) : (
              <>aucune vente sur la période</>
            )
          }
        />
      </div>
    </div>
  );
}

/* ── 2. Capital immobilisé ───────────────────────────────────────────── */

function Capital({ p }: { p: FinancePayload }) {
  const c = p.currency;
  const s = p.stock;
  const maxPieces = Math.max(1, ...p.aging.map((b) => b.pieces));
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-4">
        <CockpitTile
          label="Capital immobilisé"
          value={s.costedPieces > 0 ? fmtMoney(s.acquisitionValue, c) : "—"}
          sub={
            s.costedPieces > 0 ? (
              <>
                stock au coût d&apos;achat · connu pour {fmtPct(s.costCoverage)} des {fmtInt(s.pieces)} pièces
              </>
            ) : (
              <>aucun coût d&apos;achat saisi pour le stock</>
            )
          }
        />
        <CockpitTile
          label="Valeur commerciale"
          value={fmtMoney(s.commercialValue, c)}
          sub={<>{fmtInt(s.pieces)} pièces au prix affiché</>}
          href="/admin/stock"
        />
        <CockpitTile
          label="Marge potentielle"
          value={s.potentialMargin !== null ? fmtMoney(s.potentialMargin, c) : "—"}
          sub={
            s.potentialMargin !== null ? (
              <>{fmtPct(s.potentialMarginRate)} du prix · pièces au coût connu</>
            ) : (
              <>dès qu&apos;un coût est connu</>
            )
          }
        />
        <CockpitTile
          label="Stock à valoriser"
          value={fmtInt(s.missingCostPieces)}
          tone={s.missingCostPieces > 0 ? "alert" : undefined}
          href={s.missingCostPieces > 0 ? "/admin/stock?state=stock&cost=missing" : undefined}
          sub={
            s.missingCostPieces > 0 ? (
              <>pièce(s) sans coût · {fmtMoney(s.missingCostValue, c)} au prix · saisir →</>
            ) : (
              <span style={{ color: GOOD }}>✓ tout le stock est valorisé</span>
            )
          }
        />
      </div>

      <div className="overflow-x-auto">
        <table className={`${MONO} w-full border-collapse text-left text-[0.875rem]`}>
          <caption className={`${MONO} pb-2 text-left text-[0.8125rem] font-bold text-[#3b1d8f]`}>
            Ancienneté du stock en vente (depuis la mise en ligne)
          </caption>
          <thead>
            <tr className="border-b-2 border-[#d6d2e6]">
              <th scope="col" className={`${TH} pl-0`}>
                En ligne depuis
              </th>
              <th scope="col" className={`${TH} text-right`}>
                Pièces
              </th>
              <th scope="col" className={`${TH} w-1/3`}>
                <span className="sr-only">Part du stock</span>
              </th>
              <th scope="col" className={`${TH} text-right`}>
                Au coût
              </th>
              <th scope="col" className={`${TH} text-right`}>
                Au prix
              </th>
            </tr>
          </thead>
          <tbody>
            {p.aging.map((b, i) => (
              <tr key={b.key} className="border-b border-[#ece9f5]">
                <th scope="row" className={`${TD} pl-0 text-left font-bold text-[#1e1640]`}>
                  {b.label}
                </th>
                <td className={`${TD} text-right`}>{fmtInt(b.pieces)}</td>
                <td className="px-2 py-1.5">
                  <Bar value={b.pieces} max={maxPieces} color={i >= 2 ? "#d3164a" : i === 1 ? "#e9a23b" : "#0d8a4f"} />
                </td>
                <td className={`${TD} text-right`}>
                  {b.costedPieces > 0 ? fmtMoney(b.costValue, c) : "—"}
                  {b.costedPieces > 0 && b.costedPieces < b.pieces && (
                    <span className="text-[0.75rem] text-[#6b6785]">
                      {" "}
                      ({fmtInt(b.costedPieces)}/{fmtInt(b.pieces)})
                    </span>
                  )}
                </td>
                <td className={`${TD} text-right`}>{fmtMoney(b.commercialValue, c)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ── 3. Rentabilité par rayon ────────────────────────────────────────── */

function sellThrough(cat: CategoryFinance): number | null {
  const sold = cat.sales?.pieces ?? 0;
  const total = sold + cat.stock.pieces;
  return total > 0 ? sold / total : null;
}

function Categories({ cats, currency }: { cats: CategoryFinance[]; currency: string }) {
  if (cats.length === 0) {
    return <p className={`${MONO} text-[0.9375rem] text-[#4a4566]`}>Ni vente ni stock sur la période.</p>;
  }
  const m = (v: number | null | undefined) => fmtMoney(v ?? null, currency);
  return (
    <>
      <ul className="space-y-2 md:hidden">
        {cats.map((cat) => (
          <li key={cat.key} className={`${MONO} rounded-xl border-2 border-[#ece9f5] bg-white p-2.5 text-[0.8125rem]`}>
            <p className="text-[0.9375rem] font-bold text-[#1e1640]">{cat.label}</p>
            <p className="text-[#4a4566]">
              {fmtInt(cat.sales?.pieces ?? 0)} vendue(s) · CA HT {m(cat.sales?.revenueHt ?? 0)} · marge{" "}
              {m(cat.sales?.margin)} ({fmtPct(cat.sales?.marginRate)})
            </p>
            <p className="text-[#4a4566]">
              {fmtInt(cat.stock.pieces)} en stock · {cat.stock.costedPieces > 0 ? m(cat.stock.acquisitionValue) : "—"}{" "}
              au coût · écoulement {fmtPct(sellThrough(cat))}
            </p>
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto md:block">
        <table className={`${MONO} w-full border-collapse text-left text-[0.875rem]`}>
          <caption className="sr-only">Ventes de la période et stock actuel, par rayon</caption>
          <thead>
            <tr className="border-b-2 border-[#d6d2e6]">
              <th scope="col" className={`${TH} pl-0`}>
                Rayon
              </th>
              <th scope="col" className={`${TH} text-right`}>
                Vendues
              </th>
              <th scope="col" className={`${TH} text-right`}>
                CA HT
              </th>
              <th scope="col" className={`${TH} text-right`}>
                Coût des ventes
              </th>
              <th scope="col" className={`${TH} text-right`}>
                Marge
              </th>
              <th scope="col" className={`${TH} text-right`}>
                Taux
              </th>
              <th scope="col" className={`${TH} text-right`}>
                Délai médian
              </th>
              <th scope="col" className={`${TH} text-right`}>
                En stock
              </th>
              <th scope="col" className={`${TH} text-right`}>
                Capital (coût)
              </th>
              <th scope="col" className={`${TH} text-right`}>
                Écoulement
              </th>
            </tr>
          </thead>
          <tbody>
            {cats.map((cat) => {
              const s = cat.sales;
              return (
                <tr key={cat.key} className="border-b border-[#ece9f5] hover:bg-[#faf8ff]">
                  <th scope="row" className={`${TD} pl-0 text-left font-bold text-[#1e1640]`}>
                    {cat.label}
                  </th>
                  <td className={`${TD} text-right`}>{fmtInt(s?.pieces ?? 0)}</td>
                  <td className={`${TD} text-right`}>{m(s?.revenueHt ?? 0)}</td>
                  <td className={`${TD} text-right`}>
                    {s && s.cogs > 0 ? m(s.cogs) : "—"}
                    {s && s.uncostedLines > 0 && (
                      <span className="text-[0.75rem]" style={{ color: BAD }} title="ventes sans coût d'achat">
                        {" "}
                        +{s.uncostedLines}?
                      </span>
                    )}
                  </td>
                  <td
                    className={`${TD} text-right`}
                    style={s?.margin != null ? { color: s.margin < 0 ? BAD : GOOD } : {}}
                  >
                    {m(s?.margin)}
                  </td>
                  <td className={`${TD} text-right`}>{fmtPct(s?.marginRate)}</td>
                  <td className={`${TD} text-right`}>{days(s?.medianDaysToSell ?? null)}</td>
                  <td className={`${TD} text-right`}>{fmtInt(cat.stock.pieces)}</td>
                  <td className={`${TD} text-right`}>
                    {cat.stock.costedPieces > 0 ? m(cat.stock.acquisitionValue) : "—"}
                    {cat.stock.costedPieces > 0 && cat.stock.costedPieces < cat.stock.pieces && (
                      <span className="text-[0.75rem] text-[#6b6785]">
                        {" "}
                        ({fmtInt(cat.stock.costedPieces)}/{fmtInt(cat.stock.pieces)})
                      </span>
                    )}
                  </td>
                  <td className={`${TD} text-right`}>{fmtPct(sellThrough(cat))}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className={`${MONO} mt-2 text-[0.8125rem] text-[#6b6785]`}>
        ⓘ Écoulement : pièces vendues sur la période ÷ (vendues + encore en stock). Les ventes d&apos;une pièce retirée
        du catalogue comptent en « Sans rayon ».
      </p>
    </>
  );
}

/* ── 4. Investissement et ventes à valoriser ─────────────────────────── */

function Invest({ p }: { p: FinancePayload }) {
  const i = p.investment;
  const c = p.currency;
  const known = i.lotsCost + i.piecesCost;
  return (
    <div className="space-y-3">
      <CockpitTile
        label="Investi sur la période"
        value={i.lots > 0 || i.costedPieces > 0 ? fmtMoney(known, c) : "—"}
        sub={<>lots achetés + pièces mises en catalogue hors lot, au coût connu</>}
      />
      <ul className={`${MONO} space-y-1.5 text-[0.875rem] text-[#1e1640]`}>
        <li>
          📦 <b>{fmtInt(i.lots)}</b> lot{i.lots > 1 ? "s" : ""} acheté{i.lots > 1 ? "s" : ""} ({fmtInt(i.lotPieces)}{" "}
          pièces) : <b>{fmtMoney(i.lotsCost, c)}</b> frais compris
        </li>
        <li>
          👗 <b>{fmtInt(i.pieces)}</b> pièce{i.pieces > 1 ? "s" : ""} créée{i.pieces > 1 ? "s" : ""} hors lot :{" "}
          <b>{i.costedPieces > 0 ? fmtMoney(i.piecesCost, c) : "—"}</b>
          {i.pieces > i.costedPieces && (
            <span style={{ color: BAD }}> · {fmtInt(i.pieces - i.costedPieces)} sans coût d&apos;achat</span>
          )}
        </li>
      </ul>
    </div>
  );
}

function Uncosted({ rows, currency, total }: { rows: UncostedSale[]; currency: string; total: number }) {
  if (rows.length === 0) {
    return (
      <p className={`${MONO} text-[0.9375rem]`} style={{ color: GOOD }}>
        ✓ Toutes les ventes de la période ont un coût d&apos;achat.
      </p>
    );
  }
  return (
    <>
      <p className={`${MONO} mb-2 text-[0.875rem] text-[#4a4566]`}>
        Ces ventes n&apos;entrent pas dans la marge tant que leur coût d&apos;achat est inconnu. Le saisir depuis la
        fiche de la pièce : il s&apos;applique aussi à la vente passée.
      </p>
      <ul className="divide-y divide-[#ece9f5]">
        {rows.map((r, i) => (
          <li key={`${r.orderName}-${r.variantId}-${i}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
            <div className="min-w-0 flex-1">
              <p className={`${MONO} truncate text-[0.875rem] font-bold text-[#1e1640]`}>{r.title}</p>
              <p className={`${MONO} text-[0.75rem] text-[#6b6785]`}>
                {r.orderName} · {fmtDateTime(r.createdAt)} · {fmtMoney(r.revenue, currency, true)}
              </p>
            </div>
            {r.productId ? (
              <span className="text-[#5b2fb8]">
                <Link
                  href={`/admin/stock/${r.productId}`}
                  className={`${MONO} text-[0.8125rem] font-bold hover:underline`}
                >
                  saisir le coût →
                </Link>
              </span>
            ) : (
              <span className={`${MONO} text-[0.75rem] text-[#6b6785]`}>pièce retirée du catalogue</span>
            )}
          </li>
        ))}
      </ul>
      {total > rows.length && (
        <p className={`${MONO} mt-2 text-[0.8125rem] text-[#6b6785]`}>
          … et {fmtInt(total - rows.length)} autre(s) : les plus récentes d&apos;abord.
        </p>
      )}
    </>
  );
}

/* ── 5. Lots d'achat ─────────────────────────────────────────────────── */

function Lots({ lots, currency }: { lots: LotView[]; currency: string }) {
  if (lots.length === 0) {
    return (
      <p className={`${MONO} text-[0.9375rem] text-[#4a4566]`}>
        Aucun lot pour l&apos;instant. Un lot répartit un achat groupé (vide-dressing, friperie au kilo…) sur ses
        pièces.
      </p>
    );
  }
  const m = (v: number) => fmtMoney(v, currency, true);
  return (
    <div className="overflow-x-auto">
      <table className={`${MONO} w-full border-collapse text-left text-[0.875rem]`}>
        <caption className="sr-only">Lots d&apos;achat, du plus récent au plus ancien</caption>
        <thead>
          <tr className="border-b-2 border-[#d6d2e6]">
            <th scope="col" className={`${TH} pl-0`}>
              Lot
            </th>
            <th scope="col" className={TH}>
              Acheté le
            </th>
            <th scope="col" className={`${TH} text-right`}>
              Prix + frais
            </th>
            <th scope="col" className={`${TH} text-right`}>
              Pièces
            </th>
            <th scope="col" className={`${TH} text-right`}>
              Coût moyen
            </th>
            <th scope="col" className={`${TH} text-right`}>
              Restantes
            </th>
            <th scope="col" className={`${TH} text-right`}>
              Valeur restante
            </th>
          </tr>
        </thead>
        <tbody>
          {lots.map((l) => (
            <tr key={l.id} className="border-b border-[#ece9f5] align-top">
              <th scope="row" className="py-1.5 pr-2 pl-0 text-left">
                <p className="font-bold text-[#1e1640]">{l.label}</p>
                <p className="text-[0.75rem] font-normal text-[#6b6785]">
                  {[l.supplier, ALLOCATION_LABELS[l.allocation], l.note].filter(Boolean).join(" · ")}
                </p>
              </th>
              <td className={TD}>{new Date(`${l.purchasedOn}T12:00:00Z`).toLocaleDateString("fr-FR")}</td>
              <td className={`${TD} text-right`}>
                {m(l.total + l.fees)}
                {l.fees > 0 && <span className="block text-[0.75rem] text-[#6b6785]">dont {m(l.fees)} de frais</span>}
              </td>
              <td className={`${TD} text-right`}>{fmtInt(l.pieces)}</td>
              <td className={`${TD} text-right`}>{l.pieces > 0 ? m((l.total + l.fees) / l.pieces) : "—"}</td>
              <td className={`${TD} text-right`}>
                {fmtInt(l.inStock)}
                <span className="block text-[0.75rem] text-[#6b6785]">
                  {fmtInt(l.soldOut)} épuisée(s){l.missing > 0 && <> · {fmtInt(l.missing)} archivée(s)</>}
                </span>
              </td>
              <td className={`${TD} text-right`}>{m(l.commercialValue)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════════════ */

export function FinanceView({
  email,
  initial,
  today,
  defaultFrom,
}: {
  email: string;
  initial: RangeQuery;
  today: string;
  defaultFrom: string;
}) {
  const { range, choose, query } = usePeriodState(initial);
  const res = usePeriodResource<FinancePayload>(`/api/admin/finance?${query}`);
  const p = res.shown;
  const loading = res.loading && !!p;
  const currency = p?.currency ?? "EUR";
  const [creating, setCreating] = useState(false);
  const [lotMessage, setLotMessage] = useState<string | null>(null);
  const taken = useMemo(() => new Set(p?.lotVariants ?? []), [p]);
  const broken = p && p.status !== "ok";

  return (
    <ConsoleShell
      active="finance"
      email={email}
      query={query}
      status={<SyncStatus loading={res.loading} generatedAt={res.payload?.generatedAt} />}
      actions={
        <PlasticButton onClick={res.refresh} disabled={res.refreshing} title="Relire Shopify sans cache">
          ↻ Actualiser
        </PlasticButton>
      }
    >
      <PeriodBar range={range} onChoose={choose} today={today} defaultFrom={defaultFrom} span={p?.period} />
      {p && <Notices notices={p.notices} />}

      {res.fatal && (
        <div className="space-y-2">
          <SectionMessage tone="error">{res.fatal}</SectionMessage>
          <PlasticButton onClick={res.refresh}>Réessayer</PlasticButton>
        </div>
      )}

      {broken ? (
        <SectionMessage tone={p.status === "unconfigured" ? "off" : "error"}>{p.message}</SectionMessage>
      ) : (
        <>
          <Panel
            title="P&L.SYS — Résultat des ventes de la période"
            icon="💶"
            state={ok(p, (x) => x)}
            loading={loading}
            skeleton={
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {Array.from({ length: 6 }, (_, i) => (
                  <Skeleton key={i} className="h-36" />
                ))}
              </div>
            }
          >
            {(x) => <PnL p={x} />}
          </Panel>

          <Panel
            title="CAPITAL.SYS — Stock et capital immobilisé (aujourd'hui)"
            icon="🏦"
            state={ok(p, (x) => x)}
            loading={loading}
          >
            {(x) => <Capital p={x} />}
          </Panel>

          <Panel
            title="CATEGORY.PERF — Rentabilité par rayon"
            icon="📊"
            state={ok(p, (x) => x.categories)}
            loading={loading}
          >
            {(cats) => <Categories cats={cats} currency={currency} />}
          </Panel>

          <div className="grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <Panel
              title="INVEST.LOG — Investissement"
              icon="🛒"
              state={ok(p, (x) => x)}
              loading={loading}
            >
              {(x) => <Invest p={x} />}
            </Panel>
            <div id="a-valoriser" className="min-w-0 scroll-mt-28">
              <Panel title="UNCOSTED.LOG — Ventes à valoriser" icon="🧾" state={ok(p, (x) => x)} loading={loading}>
                {(x) => <Uncosted rows={x.uncosted} currency={currency} total={x.sales.uncostedLines} />}
              </Panel>
            </div>
          </div>

          <Panel
            title="LOTS.DB — Lots d'achat"
            icon="📦"
            state={
              !p
                ? undefined
                : p.db === "off"
                  ? {
                      status: "unconfigured",
                      message:
                        "Base interne non configurée : les lots d'achat ne peuvent pas encore être enregistrés. Ajouter Neon depuis Vercel (Storage) pour l'activer.",
                    }
                  : p.db === "error"
                    ? { status: "error", message: "Base interne injoignable : lots indisponibles pour l'instant." }
                    : { status: "ok", data: p }
            }
            loading={loading}
          >
            {(x) => (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-3">
                  {!creating && (
                    <PlasticButton
                      active
                      onClick={() => {
                        setLotMessage(null);
                        setCreating(true);
                      }}
                    >
                      ＋ Nouveau lot
                    </PlasticButton>
                  )}
                  {lotMessage && (
                    <p className={`${MONO} text-[0.875rem]`} style={{ color: GOOD }} role="status">
                      ✓ {lotMessage}
                    </p>
                  )}
                </div>
                {creating && (
                  <LotForm
                    today={today}
                    currency={currency}
                    taken={taken}
                    onCancel={() => setCreating(false)}
                    onCreated={(msg) => {
                      setCreating(false);
                      setLotMessage(msg);
                      res.refresh();
                    }}
                  />
                )}
                <Lots lots={x.lots} currency={currency} />
              </div>
            )}
          </Panel>
        </>
      )}
    </ConsoleShell>
  );
}
