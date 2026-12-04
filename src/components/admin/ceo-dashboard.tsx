"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { signOut } from "next-auth/react";
import { LCD, MONO, PINK, SectionLabel, VIOLET_BAR, WALLPAPER } from "@/components/y2k/kit";
import { LiveMonitor } from "@/components/admin/live-monitor";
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
import { PlasticButton, SectionMessage, fmtAgo } from "@/components/admin/ui";
import { MAX_CUSTOM_DAYS, RANGE_KEYS, RANGE_LABELS, type RangeKey } from "@/lib/dashboard/periods";
import type { DashboardPayload } from "@/lib/dashboard/types";

/* ══════════════════════════════════════════════════════════════
   CEO_CONSOLE.EXE — le tableau de bord

   • Bascule de période instantanée : chaque période chargée reste en
     mémoire ; y revenir affiche aussitôt ses chiffres, rafraîchis en
     arrière-plan s'ils ont plus d'une minute.
   • Pendant un chargement, les chiffres précédents restent affichés,
     estompés, plutôt qu'un écran vide.
   • Rafraîchissement automatique toutes les 2 min (onglet visible),
     le direct toutes les 15 s (voir LiveMonitor).
   ══════════════════════════════════════════════════════════════ */

const AUTO_REFRESH_MS = 120_000;
const STALE_MS = 60_000;

export interface RangeQuery {
  key: RangeKey;
  from?: string;
  to?: string;
}

type Entry = { payload?: DashboardPayload; error?: string; at: number };

function toQuery(r: RangeQuery): string {
  const q = new URLSearchParams({ range: r.key });
  if (r.key === "custom" && r.from && r.to) {
    q.set("from", r.from);
    q.set("to", r.to);
  }
  return q.toString();
}

const parisDay = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "short" });
const parisDayTime = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Paris",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
const parisClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Paris",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/* Une borne posée à minuit se lit en jours entiers : « 1 nov. → 20 nov. »
   plutôt que « 1 nov., 00:00 → 21 nov., 00:00 » (fin exclusive). */
function fmtSpan(start: number, end: number): string {
  const startAtMidnight = parisClock.format(start) === "00:00";
  const endAtMidnight = parisClock.format(end) === "00:00";
  const from = startAtMidnight ? parisDay.format(start) : parisDayTime.format(start);
  const to = endAtMidnight ? parisDay.format(end - 1) : parisDayTime.format(end);
  return `${from} → ${to}`;
}

async function loadDashboard(q: string, fresh: boolean): Promise<Entry> {
  try {
    const res = await fetch(`/api/admin/dashboard?${q}${fresh ? "&fresh=1" : ""}`, { cache: "no-store" });
    const json = (await res.json().catch(() => null)) as (DashboardPayload & { error?: string }) | null;
    if (!res.ok || !json || json.error) throw new Error(json?.error ?? `Erreur ${res.status}`);
    return { payload: json, at: Date.now() };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Erreur réseau", at: Date.now() };
  }
}

export function CeoDashboard({
  initial,
  email,
  today,
  defaultFrom,
}: {
  initial: RangeQuery;
  email: string;
  /** Date du jour à Paris, calculée par le serveur (AAAA-MM-JJ). */
  today: string;
  defaultFrom: string;
}) {
  const [range, setRange] = useState<RangeQuery>(initial);
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [refreshing, setRefreshing] = useState<string | null>(null);
  const [customOpen, setCustomOpen] = useState(initial.key === "custom");
  const [from, setFrom] = useState(initial.from ?? defaultFrom);
  const [to, setTo] = useState(initial.to ?? today);
  const [, tick] = useState(0);
  /* Dernier chargement réussi par période : lu dans les effets seulement. */
  const loadedAt = useRef(new Map<string, number>());

  const query = toQuery(range);

  const store = (q: string, entry: Entry) => {
    if (entry.payload) loadedAt.current.set(q, entry.at);
    /* Un échec ne remplace pas des chiffres déjà affichés : il s'y ajoute. */
    setEntries((e) => ({ ...e, [q]: entry.payload ? entry : { ...e[q], error: entry.error, at: e[q]?.at ?? 0 } }));
  };

  /* Chargement de la période affichée, si absente ou périmée. */
  useEffect(() => {
    const at = loadedAt.current.get(query);
    if (at && Date.now() - at < STALE_MS) return;
    let cancelled = false;
    loadDashboard(query, false).then((entry) => {
      if (!cancelled) store(query, entry);
    });
    return () => {
      cancelled = true;
    };
  }, [query]);

  /* Rafraîchissement automatique, onglet visible seulement. */
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") loadDashboard(query, false).then((entry) => store(query, entry));
    }, AUTO_REFRESH_MS);
    const clock = window.setInterval(() => tick((n) => n + 1), 15_000);
    return () => {
      window.clearInterval(id);
      window.clearInterval(clock);
    };
  }, [query]);

  const choose = (next: RangeQuery) => {
    setRange(next);
    window.history.replaceState(null, "", `/admin?${toQuery(next)}`);
  };

  const refresh = () => {
    setRefreshing(query);
    loadDashboard(query, true).then((entry) => {
      store(query, entry);
      setRefreshing((r) => (r === query ? null : r));
    });
  };

  const applyCustom = (e: React.FormEvent) => {
    e.preventDefault();
    if (!from || !to || from > to) return;
    choose({ key: "custom", from, to });
  };

  /* Les chiffres affichés : ceux de la période, sinon les derniers chargés
     (estompés) le temps que la nouvelle période arrive. */
  const current = entries[query];
  const fallback = Object.values(entries)
    .filter((e) => e.payload)
    .sort((a, b) => b.at - a.at)[0]?.payload;
  const payload = current?.payload ?? fallback;
  const loading = !current?.payload || refreshing === query;
  const fatal = current?.error && !current.payload ? current.error : null;
  const currency = payload?.currency ?? "EUR";
  const shown = fatal ? undefined : payload;

  const customInvalid = !from || !to || from > to;

  return (
    <main className="min-h-screen pb-16" style={WALLPAPER}>
      {/* ── Barre de tâches ── */}
      <header
        className="sticky top-0 z-40 border-b-2 border-[#2a1370] shadow-[0_4px_0_rgba(24,12,58,0.35)]"
        style={{ background: VIOLET_BAR }}
      >
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5 sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <span aria-hidden className="text-[1.25rem]">
              💾
            </span>
            <h1 className={`${MONO} text-[0.9375rem] font-bold tracking-[0.14em] text-white uppercase`}>
              Lil&apos;OG <span className="text-[#ffd1ee]">▸ CEO_CONSOLE.EXE</span>
            </h1>
          </div>
          <div className={`${MONO} flex flex-1 items-center gap-3 text-[0.8125rem] text-white/85`}>
            {loading ? (
              <span className="animate-pulse font-bold whitespace-nowrap text-[#ffd1ee]">◌ SYNCHRONISATION…</span>
            ) : payload ? (
              <span className="whitespace-nowrap">maj {fmtAgo(payload.generatedAt)}</span>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <PlasticButton onClick={refresh} disabled={refreshing === query} title="Relire Shopify sans cache">
              ↻ Actualiser
            </PlasticButton>
            <Link
              href="/"
              className={`${MONO} hidden text-[0.8125rem] font-bold text-white underline-offset-2 hover:underline sm:inline`}
            >
              ← boutique
            </Link>
            <button
              type="button"
              onClick={() => signOut({ callbackUrl: "/" })}
              className={`${MONO} cursor-pointer text-[0.8125rem] text-white/80 underline-offset-2 hover:underline`}
              title={email}
            >
              déconnexion
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-[1600px] space-y-6 px-3 pt-6 sm:px-6">
        {/* ── Période ── */}
        <section aria-label="Période" className="flex flex-wrap items-center gap-2">
          {RANGE_KEYS.filter((k) => k !== "custom").map((k) => (
            <PlasticButton key={k} active={range.key === k} aria-pressed={range.key === k} onClick={() => choose({ key: k })}>
              {RANGE_LABELS[k]}
            </PlasticButton>
          ))}
          <PlasticButton
            active={range.key === "custom" || customOpen}
            aria-expanded={customOpen}
            onClick={() => setCustomOpen((o) => !o)}
          >
            📅 Personnalisée
          </PlasticButton>
          {customOpen && (
            <form onSubmit={applyCustom} className={`${MONO} flex flex-wrap items-center gap-2 text-[0.875rem]`}>
              <label className="flex items-center gap-1.5">
                du
                <input
                  type="date"
                  value={from}
                  max={to || today}
                  onChange={(e) => setFrom(e.target.value)}
                  className="rounded-md border-2 border-[#c6c2d8] bg-white px-2 py-1 text-[1rem]"
                  required
                />
              </label>
              <label className="flex items-center gap-1.5">
                au
                <input
                  type="date"
                  value={to}
                  min={from}
                  max={today}
                  onChange={(e) => setTo(e.target.value)}
                  className="rounded-md border-2 border-[#c6c2d8] bg-white px-2 py-1 text-[1rem]"
                  required
                />
              </label>
              <PlasticButton type="submit" disabled={customInvalid}>
                Appliquer
              </PlasticButton>
              <span className="text-[0.8125rem] text-[#4a4566]">{MAX_CUSTOM_DAYS} jours max.</span>
            </form>
          )}
          {payload && (
            <p className={`${MONO} w-full text-[0.875rem] text-[#2b0f6b]`}>
              <span style={{ color: PINK }}>▶</span> <b>{payload.period.label}</b> · {fmtSpan(payload.period.start, payload.period.end)}
              <span className="text-[#4a4566]">
                {" "}
                · comparé à {fmtSpan(payload.period.prevStart, payload.period.prevEnd)}
              </span>
            </p>
          )}
        </section>

        {payload?.notices.length ? (
          <ul className="space-y-1.5">
            {payload.notices.map((n) => (
              <li
                key={n}
                className={`${MONO} rounded-lg border-2 border-[#e9c46a] bg-[#fff8dc] px-3 py-2 text-[0.875rem] text-[#5c4300] shadow-[3px_3px_0_rgba(24,12,58,0.18)]`}
              >
                ⚠ {n}
              </li>
            ))}
          </ul>
        ) : null}

        {fatal && (
          <div className="space-y-2">
            <SectionMessage tone="error">{fatal}</SectionMessage>
            <PlasticButton onClick={refresh}>Réessayer</PlasticButton>
          </div>
        )}

        {/* ── 1 · Temps réel & North Star ── */}
        <SectionLabel n="01" file="TEMPS RÉEL & NORTH STAR" tone="wallpaper" />
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(300px,380px)_minmax(0,1fr)]">
          <LiveMonitor />
          <KpiSection state={shown?.kpis} loading={loading && !!shown} currency={currency} />
        </div>

        {/* ── 2 · Conversion & panier ── */}
        <SectionLabel n="02" file="CONVERSION & PANIER" tone="wallpaper" />
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <FunnelSection state={shown?.funnel} loading={loading && !!shown} />
          <CartSection state={shown?.cart} loading={loading && !!shown} currency={currency} />
        </div>

        {/* ── 3 · Catalogue ── */}
        <SectionLabel n="03" file="CATALOGUE & MERCHANDISING" tone="wallpaper" />
        <div className="grid grid-cols-1 gap-6 2xl:grid-cols-2">
          <ProductsSection state={shown?.products} loading={loading && !!shown} currency={currency} />
          <RadarSection state={shown?.products} loading={loading && !!shown} currency={currency} />
        </div>

        {/* ── 4 · Acquisition, rétention, santé ── */}
        <SectionLabel n="04" file="ACQUISITION, RÉTENTION & SANTÉ" tone="wallpaper" />
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div className="min-w-0 space-y-6">
            <AcquisitionSection state={shown?.acquisition} loading={loading && !!shown} currency={currency} />
            <CustomersSection state={shown?.customers} loading={loading && !!shown} currency={currency} />
          </div>
          <HealthSection health={shown?.health} loading={loading && !!shown} currency={currency} />
        </div>

        <p className={`${LCD} pt-4 text-center text-[1.25rem] text-[#2b0f6b]/70`}>
          ◆ données réelles · Shopify Admin + mesure first-party · heure de Paris ◆
        </p>
      </div>
    </main>
  );
}
