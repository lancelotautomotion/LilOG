"use client";

import { useState } from "react";
import Link from "next/link";
import { WebhookConnect } from "@/components/admin/webhook-connect";
import { LCD, MONO } from "@/components/y2k/kit";
import {
  BAD,
  Bar,
  BigNumber,
  Card,
  Delta,
  GOOD,
  Label,
  Panel,
  PlasticButton,
  Skeleton,
  Sparkline,
  Thumb,
  fmtAgo,
  fmtDateTime,
  fmtDec,
  fmtInt,
  fmtMoney,
  fmtPct,
} from "@/components/admin/ui";
import { CHANNEL_LABELS } from "@/lib/dashboard/sources";
import type { DormantStock } from "@/lib/ops/dormant";
import type {
  Acquisition,
  CartIntel,
  CheckStatus,
  Customers,
  Funnel,
  Health,
  Kpis,
  Metric,
  ProductStat,
  ProductsData,
  SectionState,
  Vital,
} from "@/lib/dashboard/types";

type Common = { loading?: boolean; currency: string };

/* ══════════════════════════════════════════════════════════════
   1 · KPI NORTH STAR
   ══════════════════════════════════════════════════════════════ */

export function KpiTile({
  label,
  metric,
  format,
  mode = "relative",
  better = "up",
  sub,
  color,
}: {
  label: string;
  metric: Metric | null;
  format: (v: number | null) => string;
  mode?: "relative" | "points";
  better?: "up" | "down";
  sub?: React.ReactNode;
  color?: string;
}) {
  return (
    <Card className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <Label>{label}</Label>
        <Delta value={metric?.value} prev={metric?.prev} mode={mode} better={better} size="sm" />
      </div>
      <BigNumber>{format(metric?.value ?? null)}</BigNumber>
      <p className={`${MONO} min-h-[1.25rem] text-[0.8125rem] text-[#6b6785]`}>
        {sub ?? <>préc. {format(metric?.prev ?? null)}</>}
      </p>
      {metric && metric.series.length > 0 && (
        <Sparkline series={metric.series} prevSeries={metric.prevSeries} color={color} label={`Évolution : ${label}`} />
      )}
    </Card>
  );
}

const KPI_SKELETON = (
  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
    {Array.from({ length: 6 }, (_, i) => (
      <Skeleton key={i} className="h-40" />
    ))}
  </div>
);

export function KpiSection({ state, loading, currency }: { state: SectionState<Kpis> | undefined } & Common) {
  const money = (v: number | null) => fmtMoney(v, currency);
  return (
    <Panel title="NORTH_STAR.SYS — Indicateurs clés" icon="⭐" state={state} loading={loading} skeleton={KPI_SKELETON}>
      {(k) => (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <KpiTile
            label="CA brut"
            metric={k.grossRevenue}
            format={money}
            sub={<>avant remises (−{fmtMoney(k.discounts, currency)}) · TTC</>}
          />
          <KpiTile
            label="CA net"
            metric={k.netRevenue}
            format={money}
            sub={<>remises et remboursements (−{fmtMoney(k.refunds, currency)}) déduits</>}
            color="#7147d4"
          />
          <KpiTile label="Commandes" metric={k.orders} format={(v) => fmtInt(v)} color="#3b1d8f" />
          <KpiTile label="Panier moyen" metric={k.aov} format={money} color="#c2185b" />
          <KpiTile
            label="Conversion"
            metric={k.conversion}
            format={(v) => fmtPct(v)}
            mode="points"
            color={GOOD}
            sub={
              k.sessions ? (
                <>
                  {fmtInt(k.orders.value)} commande{(k.orders.value ?? 0) > 1 ? "s" : ""} / {fmtInt(k.sessions.value)} visites
                </>
              ) : (
                <>nécessite la mesure first-party</>
              )
            }
          />
          {k.margin ? (
            <KpiTile
              label="Marge brute"
              metric={k.margin}
              format={money}
              color="#0b7a75"
              sub={<>coût d&apos;achat connu sur {fmtPct(k.margin.coverage)} du CA</>}
            />
          ) : (
            <KpiTile
              label="Encaissé net"
              metric={k.netPayment}
              format={money}
              color="#0b7a75"
              sub={<>paiements − remboursements · marge : saisir les coûts d&apos;achat (module 02)</>}
            />
          )}
        </div>
      )}
    </Panel>
  );
}

/* ══════════════════════════════════════════════════════════════
   2 · ENTONNOIR
   ══════════════════════════════════════════════════════════════ */

const FUNNEL_COLORS = ["#3b1d8f", "#5a34b8", "#7147d4", "#b03fc4", "#ff3fb0"];

export function FunnelSection({ state, loading }: { state: SectionState<Funnel> | undefined; loading?: boolean }) {
  return (
    <Panel title="FUNNEL.EXE — Entonnoir de conversion" icon="🔻" state={state} loading={loading}>
      {(f) => {
        const top = f.steps[0]?.value ?? 0;
        const perVisit = top ? f.pageViews.value / top : null;
        return (
          <>
          {/* L'unité des « Vues » de Google Analytics : chaque page ouverte
              compte, là où une visite ne compte qu'une fois. */}
          <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border-2 border-[#e6e2f3] bg-[#f7f5fd] px-3 py-2">
            <span className={`${MONO} text-[0.875rem] text-[#4a4566]`}>
              <b className="text-[#1e1640]">Pages vues</b>{" "}
              <span className={`${LCD} ml-1 text-[1.5rem] leading-none text-[#1e1640]`}>{fmtInt(f.pageViews.value)}</span>
              {perVisit !== null && <span className="ml-2">· {fmtDec(perVisit)} par visite</span>}
            </span>
            <Delta value={f.pageViews.value} prev={f.pageViews.prev} size="sm" />
          </div>
          <ol className="space-y-2.5">
            {f.steps.map((s, i) => {
              const before = i > 0 ? f.steps[i - 1].value : null;
              const pass = before && s.value !== null ? s.value / before : null;
              const ofTop = top && s.value !== null ? s.value / top : null;
              return (
                <li key={s.key}>
                  {i > 0 && (
                    <p className={`${MONO} mb-1 pl-1 text-[0.8125rem] text-[#6b6785]`}>
                      ↓ passage {fmtPct(pass)}
                      {pass !== null && (
                        <span className="ml-2 font-bold" style={{ color: pass < 0.2 ? BAD : "#6b6785" }}>
                          perte {fmtPct(1 - pass)}
                        </span>
                      )}
                    </p>
                  )}
                  <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="mb-1 flex items-baseline justify-between gap-2">
                        <span className={`${MONO} truncate text-[0.9375rem] font-bold text-[#1e1640]`}>{s.label}</span>
                        <span className={`${LCD} text-[1.75rem] leading-none text-[#1e1640]`}>{fmtInt(s.value)}</span>
                      </div>
                      <div className="h-5 w-full overflow-hidden rounded-md bg-[#e6e2f3]">
                        <div
                          className="h-full rounded-md"
                          style={{
                            width: `${Math.max(ofTop ? ofTop * 100 : 0, s.value ? 1.5 : 0)}%`,
                            background: FUNNEL_COLORS[i],
                          }}
                        />
                      </div>
                    </div>
                    <div className="flex w-[7.5rem] shrink-0 flex-col items-end gap-1">
                      <span className={`${MONO} text-[0.8125rem] text-[#6b6785]`}>{i === 0 ? "base" : `${fmtPct(ofTop)} des visites`}</span>
                      <Delta value={s.value} prev={s.prev} size="sm" />
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
          </>
        );
      }}
    </Panel>
  );
}

/* ══════════════════════════════════════════════════════════════
   2 bis · INTELLIGENCE PANIER
   ══════════════════════════════════════════════════════════════ */

function MiniStat({
  label,
  value,
  delta,
  hint,
}: {
  label: string;
  value: string;
  delta?: React.ReactNode;
  hint?: string;
}) {
  return (
    <Card className="min-w-0">
      <Label className="!text-[0.75rem] sm:!text-[0.8125rem]">{label}</Label>
      <p className={`${LCD} mt-1 text-[2rem] leading-none text-[#1e1640]`}>{value}</p>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">{delta}</div>
      {hint && <p className={`${MONO} mt-1 text-[0.8125rem] leading-snug text-[#6b6785]`}>{hint}</p>}
    </Card>
  );
}

export function CartSection({ state, loading, currency }: { state: SectionState<CartIntel> | undefined } & Common) {
  return (
    <Panel title="CART_INTEL.DLL — Intelligence panier" icon="🛒" state={state} loading={loading}>
      {(c) => (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <MiniStat
              label="Ajout au panier"
              value={fmtPct(c.addToCartRate.value)}
              delta={<Delta {...c.addToCartRate} mode="points" size="sm" />}
              hint="visites avec ajout"
            />
            <MiniStat
              label="Abandon panier"
              value={fmtPct(c.cartAbandonment.value)}
              delta={<Delta {...c.cartAbandonment} mode="points" better="down" size="sm" />}
              hint="paniers sans commande"
            />
            <MiniStat
              label="Abandon paiement"
              value={fmtPct(c.checkoutAbandonment.value)}
              delta={<Delta {...c.checkoutAbandonment} mode="points" better="down" size="sm" />}
              hint="paiements commencés, non finis"
            />
            <MiniStat
              label="Articles / commande"
              value={fmtDec(c.upt.value)}
              delta={<Delta {...c.upt} size="sm" />}
              hint="UPT"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            <Card>
              <Label>💤 CA dormant · paniers abandonnés</Label>
              {c.abandoned ? (
                <>
                  <div className="mt-1 flex flex-wrap items-end gap-3">
                    <BigNumber className="!text-[2.5rem]" >{fmtMoney(c.abandoned.value, currency)}</BigNumber>
                    <Delta value={c.abandoned.value} prev={c.abandoned.prevValue} better="down" size="sm" />
                  </div>
                  <p className={`${MONO} mt-1.5 text-[0.875rem] text-[#4a4566]`}>
                    {fmtInt(c.abandoned.count)} paiement{c.abandoned.count > 1 ? "s" : ""} abandonné
                    {c.abandoned.count > 1 ? "s" : ""} avec coordonnées · {fmtInt(c.abandoned.recovered)} récupéré
                    {c.abandoned.recovered > 1 ? "s" : ""}
                  </p>
                  <p className={`${MONO} mt-1 text-[0.8125rem] text-[#6b6785]`}>
                    À relancer : Shopify admin → Commandes → Paiements abandonnés (adresse, articles, lien de relance).
                  </p>
                </>
              ) : (
                <p className={`${MONO} mt-2 text-[0.875rem] text-[#6b6785]`}>Indisponible (voir notes).</p>
              )}
            </Card>

            <Card>
              <Label>🏷 Codes promo</Label>
              {c.discounts ? (
                <>
                  <div className="mt-1 flex flex-wrap items-end gap-3">
                    <BigNumber className="!text-[2.5rem]">{fmtPct(c.discounts.share.value)}</BigNumber>
                    <Delta {...c.discounts.share} mode="points" size="sm" />
                  </div>
                  <p className={`${MONO} mt-1 text-[0.875rem] text-[#4a4566]`}>
                    des commandes avec un code · {fmtMoney(c.discounts.total, currency)} de remises
                  </p>
                  {c.discounts.codes.length > 0 && (
                    <table className={`${MONO} mt-2 w-full text-[0.875rem]`}>
                      <tbody>
                        {c.discounts.codes.map((d) => (
                          <tr key={d.code} className="border-t border-[#ece9f5]">
                            <td className="py-1 font-bold text-[#3b1d8f]">{d.code}</td>
                            <td className="py-1 text-right">{fmtInt(d.orders)} cmd</td>
                            <td className="py-1 text-right text-[#6b6785]">{fmtMoney(d.revenue, currency)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </>
              ) : (
                <p className={`${MONO} mt-2 text-[0.875rem] text-[#6b6785]`}>Indisponible.</p>
              )}
            </Card>
          </div>

          <Card>
            <Label>⚠ Ajoutées au panier, jamais achetées</Label>
            <p className={`${MONO} mt-0.5 text-[0.8125rem] text-[#6b6785]`}>
              Friction probable : prix, frais de port, taille, hésitation. À regarder en premier.
            </p>
            {c.addedNotBought === null ? (
              <p className={`${MONO} mt-2 text-[0.875rem] text-[#6b6785]`}>Nécessite la mesure first-party.</p>
            ) : c.addedNotBought.length === 0 ? (
              <p className={`${MONO} mt-2 text-[0.875rem] text-[#6b6785]`}>Aucune sur la période.</p>
            ) : (
              <ul className="mt-2 divide-y divide-[#ece9f5]">
                {c.addedNotBought.map((p) => (
                  <li key={p.handle} className="flex items-center gap-3 py-1.5">
                    <Thumb src={p.image} alt={p.title} />
                    <div className="min-w-0 flex-1">
                      <a
                        href={`/products/${p.handle}`}
                        target="_blank"
                        rel="noreferrer"
                        className={`${MONO} block truncate text-[0.9375rem] text-[#1e1640] hover:underline`}
                      >
                        {p.title}
                      </a>
                      <p className={`${MONO} text-[0.8125rem] text-[#4a4566]`}>
                        {fmtMoney(p.price, currency)} · <b className="text-[#c2185b]">{fmtInt(p.adds)}</b> ajout
                        {p.adds > 1 ? "s" : ""} · {fmtInt(p.views)} vues
                        {!p.available && (
                          <span className="ml-1.5 rounded bg-[#ece9f5] px-1.5 text-[#6b6785]">vendue</span>
                        )}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </Panel>
  );
}

/* ══════════════════════════════════════════════════════════════
   3 · MERCHANDISING
   ══════════════════════════════════════════════════════════════ */

type SortKey = "revenue" | "views" | "conversion" | "adds";
const SORTS: { key: SortKey; label: string; needsTraffic: boolean }[] = [
  { key: "revenue", label: "CA généré", needsTraffic: false },
  { key: "views", label: "Vues", needsTraffic: true },
  { key: "conversion", label: "Conversion", needsTraffic: true },
  { key: "adds", label: "Ajouts panier", needsTraffic: true },
];
/* Sous ce nombre de vues, un taux de conversion n'est que du bruit (1 vue,
   1 vente = 100 %). */
const MIN_VIEWS_FOR_RATE = 5;

function sortRows(rows: ProductStat[], key: SortKey): ProductStat[] {
  const list = key === "conversion" ? rows.filter((r) => r.views >= MIN_VIEWS_FOR_RATE && r.units > 0) : rows;
  const val = (r: ProductStat) => (key === "conversion" ? (r.conversion ?? 0) : r[key]);
  return [...list].filter((r) => val(r) > 0).sort((a, b) => val(b) - val(a)).slice(0, 12);
}

export function ProductsSection({ state, loading, currency }: { state: SectionState<ProductsData> | undefined } & Common) {
  const [sort, setSort] = useState<SortKey>("revenue");
  return (
    <Panel title="TOP_PIECES.EXE — Performance produits" icon="🏆" state={state} loading={loading}>
      {(d) => {
        const rows = sortRows(d.rows, d.trafficAvailable ? sort : "revenue");
        return (
          <>
            <div className="mb-3 flex flex-wrap gap-2" role="tablist" aria-label="Classer par">
              {SORTS.map((s) => (
                <PlasticButton
                  key={s.key}
                  role="tab"
                  aria-selected={sort === s.key}
                  active={sort === s.key}
                  disabled={s.needsTraffic && !d.trafficAvailable}
                  onClick={() => setSort(s.key)}
                >
                  {s.label}
                </PlasticButton>
              ))}
            </div>
            {rows.length === 0 ? (
              <p className={`${MONO} text-[0.9375rem] text-[#6b6785]`}>Aucune donnée sur la période.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className={`${MONO} w-full min-w-[560px] text-[0.875rem]`}>
                  <thead>
                    <tr className="text-left text-[0.8125rem] tracking-[0.06em] text-[#5b2fb8] uppercase">
                      <th className="pb-2">#</th>
                      <th className="pb-2">Pièce</th>
                      <th className="pb-2 text-right">CA</th>
                      <th className="pb-2 text-right">Ventes</th>
                      <th className="pb-2 text-right">Vues</th>
                      <th className="pb-2 text-right">Ajouts</th>
                      <th className="pb-2 text-right">Conv.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={r.handle} className="border-t border-[#e3e0ef] bg-white/60">
                        <td className={`${LCD} py-1.5 pr-2 text-[1.25rem] text-[#7147d4]`}>{i + 1}</td>
                        <td className="py-1.5 pr-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <Thumb src={r.image} alt={r.title} />
                            <div className="min-w-0">
                              {r.handle.startsWith("#") ? (
                                <span className="block truncate text-[#1e1640]">{r.title}</span>
                              ) : (
                                <a
                                  href={`/products/${r.handle}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="block max-w-[16rem] truncate text-[#1e1640] hover:underline"
                                >
                                  {r.title}
                                </a>
                              )}
                              <span className="text-[0.8125rem] text-[#6b6785]">
                                {fmtMoney(r.price, currency)} · {r.available ? "en ligne" : "vendue / hors ligne"}
                              </span>
                            </div>
                          </div>
                        </td>
                        <td className="py-1.5 text-right font-bold">{fmtMoney(r.revenue, currency)}</td>
                        <td className="py-1.5 text-right">{fmtInt(r.units)}</td>
                        <td className="py-1.5 text-right">{d.trafficAvailable ? fmtInt(r.views) : "—"}</td>
                        <td className="py-1.5 text-right">{d.trafficAvailable ? fmtInt(r.adds) : "—"}</td>
                        <td className="py-1.5 text-right">
                          {r.views >= MIN_VIEWS_FOR_RATE ? fmtPct(r.conversion) : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        );
      }}
    </Panel>
  );
}

function RadarList<T extends ProductStat>({
  items,
  empty,
  line,
  currency,
}: {
  items: T[];
  empty: string;
  line: (p: T) => React.ReactNode;
  currency: string;
}) {
  if (items.length === 0) return <p className={`${MONO} mt-2 text-[0.875rem] text-[#6b6785]`}>{empty}</p>;
  return (
    <ul className="mt-2 divide-y divide-[#ece9f5]">
      {items.map((p) => (
        <li key={p.handle} className="flex items-center gap-2 py-1.5">
          <Thumb src={p.image} alt={p.title} />
          <div className="min-w-0 flex-1">
            <a
              href={`/products/${p.handle}`}
              target="_blank"
              rel="noreferrer"
              className={`${MONO} block truncate text-[0.875rem] text-[#1e1640] hover:underline`}
            >
              {p.title}
            </a>
            <p className={`${MONO} text-[0.8125rem] text-[#6b6785]`}>
              {fmtMoney(p.price, currency)} · {line(p)}
            </p>
          </div>
        </li>
      ))}
    </ul>
  );
}

function DormantCard({ d, costs, currency }: { d: DormantStock; costs: boolean; currency: string }) {
  const m = (v: number | null) => fmtMoney(v, currency);
  return (
    <Card>
      <Label>🧊 Stock dormant</Label>
      <p className={`${MONO} text-[0.8125rem] text-[#6b6785]`}>
        En ligne depuis plus de 30 j, aucune vente sur 30 j :{" "}
        <b className="text-[#1e1640]">
          {fmtInt(d.units)} pièce{d.units > 1 ? "s" : ""} ·{" "}
          {m(d.commercialValue)} au prix
        </b>
        {costs && d.costedReferences > 0 && (
          <>
            {" "}
            · <b className="text-[#1e1640]">{m(d.costValue)} au coût</b> ({fmtInt(d.costedReferences)}/{fmtInt(d.references)}{" "}
            pièces au coût connu) · marge potentielle {m(d.potentialMargin)}
          </>
        )}
        {d.untracked > 0 && <> · {fmtInt(d.untracked)} pièce(s) au stock non suivi, non valorisée(s)</>}
      </p>
      {d.byCategory.length > 1 && (
        <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Stock dormant par rayon">
          {d.byCategory.map((c) => (
            <li
              key={c.key}
              className={`${MONO} rounded-full border border-[#d6d2e6] bg-[#f7f5fc] px-2 py-0.5 text-[0.75rem] text-[#3b1d8f]`}
            >
              <b>{c.label}</b> {fmtInt(c.references)} · {m(c.commercialValue)}
            </li>
          ))}
        </ul>
      )}
      {d.pieces.length === 0 ? (
        <p className={`${MONO} mt-2 text-[0.875rem] text-[#6b6785]`}>Aucun stock dormant.</p>
      ) : (
        <ul className="mt-2 divide-y divide-[#ece9f5]">
          {d.pieces.map((p) => (
            <li key={p.productId} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
              <Thumb src={p.image} alt={p.title} />
              <div className="min-w-0 flex-1 basis-56">
                <a
                  href={`/products/${p.handle}`}
                  target="_blank"
                  rel="noreferrer"
                  className={`${MONO} block truncate text-[0.875rem] font-bold text-[#1e1640] hover:underline`}
                >
                  {p.title}
                </a>
                <p className={`${MONO} text-[0.8125rem] text-[#6b6785]`}>
                  {p.categoryLabel} · {m(p.price)} · en ligne {fmtInt(p.onlineDays)} j
                  {p.stockDays > p.onlineDays && <> (en stock {fmtInt(p.stockDays)} j)</>}
                  {p.views !== null && <> · {fmtInt(p.views)} vues</>} ·{" "}
                  {p.costValue !== null ? (
                    <>
                      coût {m(p.costValue)} · marge {m(p.potentialMargin)}
                    </>
                  ) : (
                    <span style={{ color: BAD }}>coût inconnu</span>
                  )}
                </p>
                <p className={`${MONO} text-[0.8125rem] font-bold text-[#5b2fb8]`}>→ {p.action}</p>
              </div>
              <span className="text-[#5b2fb8]">
                <Link href={`/admin/stock/${p.productId}`} className={`${MONO} text-[0.8125rem] font-bold hover:underline`}>
                  fiche
                </Link>
              </span>
            </li>
          ))}
        </ul>
      )}
      {d.references > d.pieces.length && (
        <p className={`${MONO} mt-2 text-[0.8125rem] text-[#5b2fb8]`}>
          <Link href="/admin/stock?state=stock&sort=old" className="font-bold hover:underline">
            Voir tout le stock, du plus ancien au plus récent →
          </Link>
        </p>
      )}
    </Card>
  );
}

export function RadarSection({ state, loading, currency }: { state: SectionState<ProductsData> | undefined } & Common) {
  return (
    <Panel title="RADAR.SYS — Opportunités & alertes stock" icon="📡" state={state} loading={loading}>
      {(d) => {
        const r = d.radar;
        const urgent = [...r.hot, ...r.lowStock.filter((l) => !r.hot.some((h) => h.handle === l.handle))];
        return (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Card>
              <Label>💎 Pépites sous-exposées</Label>
              <p className={`${MONO} text-[0.8125rem] text-[#6b6785]`}>Peu vues, mais ajoutées au panier : à pousser.</p>
              <RadarList
                items={r.gems}
                currency={currency}
                empty={d.trafficAvailable ? "Rien à signaler." : "Nécessite la mesure first-party."}
                line={(p) => `${fmtInt(p.views)} vues · ${fmtPct(p.addRate)} d'ajout`}
              />
            </Card>
            <Card>
              <Label>🕳 Fuites d&apos;audience</Label>
              <p className={`${MONO} text-[0.8125rem] text-[#6b6785]`}>
                Très vues, jamais ajoutées : prix, photos ou taille à revoir.
              </p>
              <RadarList
                items={r.leaks}
                currency={currency}
                empty={d.trafficAvailable ? "Rien à signaler." : "Nécessite la mesure first-party."}
                line={(p) => `${fmtInt(p.views)} vues · 0 ajout`}
              />
            </Card>
            <Card>
              <Label>🔥 Convoitées · bientôt épuisées</Label>
              <p className={`${MONO} text-[0.8125rem] text-[#6b6785]`}>
                Pièce unique dans plusieurs paniers, ou stock limité qui part vite.
              </p>
              <RadarList
                items={urgent}
                currency={currency}
                empty="Rien à signaler."
                line={(p) =>
                  "unitsLast30" in p
                    ? `${fmtInt(p.inventory)} en stock · ${fmtInt((p as { unitsLast30: number }).unitsLast30)} vendues / 30 j`
                    : `${fmtInt(p.adds)} paniers · dernière pièce`
                }
              />
            </Card>
            <DormantCard d={r.dormant} costs={r.dormantCosts} currency={currency} />
          </div>
        );
      }}
    </Panel>
  );
}

/* ══════════════════════════════════════════════════════════════
   4 · ACQUISITION
   ══════════════════════════════════════════════════════════════ */

export function AcquisitionSection({ state, loading, currency }: { state: SectionState<Acquisition> | undefined } & Common) {
  return (
    <Panel title="ACQUISITION.LOG — Trafic & CA par source" icon="🧭" state={state} loading={loading}>
      {(a) => {
        const maxSessions = Math.max(...a.channels.map((c) => c.sessions), 1);
        const totalRevenue = a.channels.reduce((s, c) => s + c.revenue, 0);
        return (
          <div className="space-y-4">
            <div className="overflow-x-auto">
              <table className={`${MONO} w-full min-w-[620px] text-[0.875rem]`}>
                <thead>
                  <tr className="text-left text-[0.8125rem] tracking-[0.06em] text-[#5b2fb8] uppercase">
                    <th className="pb-2">Canal</th>
                    <th className="pb-2">Visites</th>
                    <th className="pb-2 text-right">→ Panier</th>
                    <th className="pb-2 text-right">→ Paiement</th>
                    <th className="pb-2 text-right">Commandes</th>
                    <th className="pb-2 text-right">CA attribué</th>
                  </tr>
                </thead>
                <tbody>
                  {a.channels.map((c) => (
                    <tr key={c.channel} className="border-t border-[#e3e0ef] bg-white/60 align-middle">
                      <td className="py-2 pr-2 font-bold text-[#1e1640]">{c.label}</td>
                      <td className="py-2 pr-3">
                        <div className="flex items-center gap-2">
                          <span className="w-12 shrink-0 text-right">{a.trafficAvailable ? fmtInt(c.sessions) : "—"}</span>
                          <div className="w-24 shrink-0">
                            <Bar value={c.sessions} max={maxSessions} />
                          </div>
                          {a.trafficAvailable && <Delta value={c.sessions} prev={c.prevSessions || null} size="sm" />}
                        </div>
                      </td>
                      <td className="py-2 text-right">{c.sessions ? fmtPct(c.cartSessions / c.sessions) : "—"}</td>
                      <td className="py-2 text-right font-bold">
                        {c.sessions ? fmtPct(c.checkoutSessions / c.sessions) : "—"}
                      </td>
                      <td className="py-2 text-right">{fmtInt(c.orders)}</td>
                      <td className="py-2 text-right">
                        {fmtMoney(c.revenue, currency)}
                        {totalRevenue > 0 && (
                          <span className="block text-[0.8125rem] text-[#6b6785]">{fmtPct(c.revenue / totalRevenue)}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {a.details.length > 0 && (
              <Card>
                <Label>Sources détaillées</Label>
                <ul className={`${MONO} mt-2 grid grid-cols-1 gap-x-6 gap-y-1 text-[0.875rem] sm:grid-cols-2`}>
                  {a.details.slice(0, 12).map((d) => (
                    /* La source précise (instagram, tiktok, google…) passe en
                       premier et n'est jamais tronquée : sur téléphone, le
                       libellé du canal la poussait hors de la ligne et seul
                       « Réseaux sociau… » restait lisible. */
                    <li key={`${d.channel}|${d.detail}`} className="flex items-center justify-between gap-3 border-b border-dotted border-[#ddd9ec] py-1">
                      <span className="min-w-0">
                        <b className="block [overflow-wrap:anywhere] text-[#1e1640]">{d.detail}</b>
                        <span className="block text-[0.8125rem] text-[#6b6785]">{d.channel ? CHANNEL_LABELS[d.channel] : "?"}</span>
                      </span>
                      <span className="shrink-0 text-right text-[#4a4566]">
                        {fmtInt(d.sessions)} visite{d.sessions > 1 ? "s" : ""}
                        <span className="block">
                          <b style={{ color: d.checkouts ? GOOD : undefined }}>{fmtInt(d.checkouts)}</b> paiement
                          {d.checkouts > 1 ? "s" : ""}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              </Card>
            )}

            <p className={`${MONO} text-[0.8125rem] leading-snug text-[#6b6785]`}>
              ⓘ CA attribué : {fmtInt(a.attributedOrders)} commande{a.attributedOrders > 1 ? "s" : ""} sur{" "}
              {fmtInt(a.totalOrders)}. L&apos;attribution n&apos;a lieu que pour les clientes qui acceptent la mesure
              d&apos;audience, et seulement pour les paiements démarrés depuis la mise en service. Les colonnes « → Panier » et
              « → Paiement » couvrent, elles, toutes les visites.
            </p>
          </div>
        );
      }}
    </Panel>
  );
}

/* ══════════════════════════════════════════════════════════════
   4 bis · CLIENTS
   ══════════════════════════════════════════════════════════════ */

export function CustomersSection({ state, loading, currency }: { state: SectionState<Customers> | undefined } & Common) {
  return (
    <Panel title="CLIENTS.DB — Nouvelles vs fidèles" icon="💗" state={state} loading={loading}>
      {(c) => {
        const total = c.newCustomers + c.returningCustomers;
        const newShare = total ? c.newCustomers / total : 0;
        return (
          <div className="space-y-3">
            <Card>
              <div className="flex items-baseline justify-between">
                <Label>Clientes sur la période</Label>
                <span className={`${LCD} text-[2rem] leading-none`}>{fmtInt(c.customers)}</span>
              </div>
              <div className="mt-2 flex h-4 w-full overflow-hidden rounded-full bg-[#e6e2f3]" aria-hidden>
                <div style={{ width: `${newShare * 100}%`, background: "#ff3fb0" }} />
                <div style={{ width: `${(1 - newShare) * 100}%`, background: "#3b1d8f" }} />
              </div>
              <div className={`${MONO} mt-2 grid grid-cols-2 gap-2 text-[0.875rem]`}>
                <p>
                  <span className="mr-1 inline-block h-2.5 w-2.5 rounded-full bg-[#ff3fb0]" />
                  <b>{fmtInt(c.newCustomers)}</b> nouvelles
                  <span className="block text-[#6b6785]">{fmtMoney(c.newRevenue, currency)}</span>
                </p>
                <p>
                  <span className="mr-1 inline-block h-2.5 w-2.5 rounded-full bg-[#3b1d8f]" />
                  <b>{fmtInt(c.returningCustomers)}</b> fidèles
                  <span className="block text-[#6b6785]">{fmtMoney(c.returningRevenue, currency)}</span>
                </p>
              </div>
            </Card>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <MiniStat
                label="Taux de réachat"
                value={fmtPct(c.repeatRate.value)}
                delta={<Delta {...c.repeatRate} mode="points" size="sm" />}
                hint="clientes à 2 commandes et plus"
              />
              <MiniStat label="LTV moyenne" value={fmtMoney(c.avgLtv, currency)} hint="total dépensé depuis toujours" />
              <MiniStat label="Commandes / cliente" value={fmtDec(c.avgOrdersPerCustomer)} hint="depuis toujours" />
            </div>
          </div>
        );
      }}
    </Panel>
  );
}

/* ══════════════════════════════════════════════════════════════
   4 ter · SANTÉ TECHNIQUE
   ══════════════════════════════════════════════════════════════ */

const LED: Record<CheckStatus, { color: string; label: string }> = {
  ok: { color: "#19c37d", label: "OK" },
  warn: { color: "#f5a524", label: "LENT" },
  down: { color: "#e5364d", label: "PANNE" },
  off: { color: "#a3a0b8", label: "OFF" },
};

/* Seuils Google « bon / à améliorer / mauvais » au 75e centile. */
const VITAL_THRESHOLDS: Record<Vital["metric"], [number, number]> = {
  LCP: [2500, 4000],
  INP: [200, 500],
  CLS: [0.1, 0.25],
  TTFB: [800, 1800],
};
const GROUP_LABELS: Record<Vital["group"], string> = {
  home: "Accueil",
  product: "Fiche",
  listing: "Rayons",
  cart: "Panier",
  other: "Autres",
};

function VitalCell({ v }: { v: Vital | undefined }) {
  if (!v || v.p75 === null) return <td className="py-1 text-center text-[#a3a0b8]">—</td>;
  const [good, poor] = VITAL_THRESHOLDS[v.metric];
  const color = v.p75 <= good ? "#0d8a4f" : v.p75 <= poor ? "#b26a00" : BAD;
  const text = v.metric === "CLS" ? v.p75.toFixed(2) : v.p75 >= 1000 ? `${(v.p75 / 1000).toFixed(1)} s` : `${Math.round(v.p75)} ms`;
  return (
    <td className="py-1 text-center font-bold" style={{ color }} title={`${v.samples} mesures`}>
      {text}
    </td>
  );
}

export function HealthSection({ health, loading, currency }: { health: Health | undefined } & Common) {
  const state: SectionState<Health> | undefined = health ? { status: "ok", data: health } : undefined;
  return (
    <Panel title="SYSTEM_HEALTH.SYS — Santé technique" icon="🩺" state={state} loading={loading}>
      {(h) => (
        <div className="space-y-3">
          <ul className="space-y-1.5">
            {h.checks.map((c) => (
              <li key={c.key} className="flex items-start gap-2.5 rounded-lg border border-[#e3e0ef] bg-white/70 px-2.5 py-1.5">
                <span
                  aria-hidden
                  className="mt-1 h-3 w-3 shrink-0 rounded-full"
                  style={{ background: LED[c.status].color, boxShadow: `0 0 6px ${LED[c.status].color}` }}
                />
                <div className={`${MONO} min-w-0 flex-1 text-[0.875rem]`}>
                  <p className="flex flex-wrap items-baseline justify-between gap-x-2">
                    <b className="text-[#1e1640]">{c.label}</b>
                    <span className="text-[0.8125rem] font-bold" style={{ color: LED[c.status].color }}>
                      {LED[c.status].label}
                      {c.latencyMs !== undefined && ` · ${c.latencyMs} ms`}
                    </span>
                  </p>
                  <p className="text-[0.8125rem] leading-snug text-[#6b6785]">{c.detail}</p>
                  {c.key === "webhooks" && (c.status === "warn" || c.status === "off") && <WebhookConnect />}
                </div>
              </li>
            ))}
          </ul>

          <Card>
            <Label>Core Web Vitals · p75 (300 dernières mesures)</Label>
            {h.vitals === null ? (
              <p className={`${MONO} mt-2 text-[0.875rem] text-[#6b6785]`}>Nécessite la mesure first-party.</p>
            ) : h.vitals.every((v) => v.p75 === null) ? (
              <p className={`${MONO} mt-2 text-[0.875rem] text-[#6b6785]`}>Pas encore de mesure.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className={`${MONO} mt-2 w-full text-[0.875rem]`}>
                  <thead>
                    <tr className="text-[0.8125rem] text-[#5b2fb8]">
                      <th className="pb-1 text-left" />
                      {(["home", "product", "listing", "cart"] as const).map((g) => (
                        <th key={g} className="pb-1 text-center">
                          {GROUP_LABELS[g]}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {(["LCP", "INP", "CLS", "TTFB"] as const).map((m) => (
                      <tr key={m} className="border-t border-[#ece9f5]">
                        <th className="py-1 text-left font-bold text-[#1e1640]">{m}</th>
                        {(["home", "product", "listing", "cart"] as const).map((g) => (
                          <VitalCell key={g} v={h.vitals?.find((v) => v.metric === m && v.group === g)} />
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card>
            <Label>Paiements à surveiller</Label>
            {h.payments === null ? (
              <p className={`${MONO} mt-2 text-[0.875rem] text-[#6b6785]`}>Indisponible.</p>
            ) : h.payments.length === 0 ? (
              <p className={`${MONO} mt-2 text-[0.875rem] text-[#0d8a4f]`}>
                ✓ Aucun paiement en attente ou échoué{h.cancelledOrders ? ` · ${h.cancelledOrders} commande(s) annulée(s)` : ""}.
              </p>
            ) : (
              <ul className={`${MONO} mt-2 space-y-1 text-[0.875rem]`}>
                {h.payments.map((p) => (
                  <li key={p.name} className="flex justify-between gap-2">
                    <span>
                      <b>{p.name}</b> · {fmtDateTime(p.createdAt)}
                    </span>
                    <span className="text-[#b26a00]">
                      {p.status} · {fmtMoney(p.total, currency)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <Label>Erreurs récentes (panier)</Label>
            {h.errors === null ? (
              <p className={`${MONO} mt-2 text-[0.875rem] text-[#6b6785]`}>Nécessite la mesure first-party.</p>
            ) : h.errors.length === 0 ? (
              <p className={`${MONO} mt-2 text-[0.875rem] text-[#0d8a4f]`}>✓ Aucune erreur enregistrée.</p>
            ) : (
              <ul className={`${MONO} mt-2 max-h-48 space-y-1 overflow-y-auto text-[0.8125rem]`}>
                {h.errors.map((e, i) => (
                  <li key={`${e.t}-${i}`} className="border-b border-dotted border-[#ece9f5] pb-1">
                    <span className="text-[#6b6785]">{fmtAgo(e.t)} · </span>
                    <b className="text-[#8f1238]">{e.kind}</b> {e.message}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </Panel>
  );
}
