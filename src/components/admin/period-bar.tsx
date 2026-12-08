"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { MONO, PINK } from "@/components/y2k/kit";
import { PlasticButton, fmtAgo } from "@/components/admin/ui";
import { MAX_CUSTOM_DAYS, RANGE_KEYS, RANGE_LABELS } from "@/lib/dashboard/periods";
import { rangeToQuery, type RangeQuery } from "@/lib/dashboard/range-query";

/* Sélecteur de période partagé par les modules qui en dépendent
   (finance, catalogue, conversion, clientes, santé). La période vit
   dans l'adresse : un favori ou un lien partagé rouvre la même vue. */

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
export function fmtSpan(start: number, end: number): string {
  const startAtMidnight = parisClock.format(start) === "00:00";
  const endAtMidnight = parisClock.format(end) === "00:00";
  const from = startAtMidnight ? parisDay.format(start) : parisDayTime.format(start);
  const to = endAtMidnight ? parisDay.format(end - 1) : parisDayTime.format(end);
  return `${from} → ${to}`;
}

export interface PeriodSpan {
  label: string;
  start: number;
  end: number;
  prevStart: number;
  prevEnd: number;
}

/** Période choisie, gardée dans l'adresse de la page sans la recharger. */
export function usePeriodState(initial: RangeQuery) {
  const pathname = usePathname();
  const [range, setRange] = useState<RangeQuery>(initial);
  const choose = (next: RangeQuery) => {
    setRange(next);
    window.history.replaceState(null, "", `${pathname}?${rangeToQuery(next)}`);
  };
  return { range, choose, query: rangeToQuery(range) };
}

export function PeriodBar({
  range,
  onChoose,
  today,
  defaultFrom,
  span,
}: {
  range: RangeQuery;
  onChoose: (r: RangeQuery) => void;
  today: string;
  defaultFrom: string;
  span?: PeriodSpan;
}) {
  const [customOpen, setCustomOpen] = useState(range.key === "custom");
  const [from, setFrom] = useState(range.from ?? defaultFrom);
  const [to, setTo] = useState(range.to ?? today);
  const customInvalid = !from || !to || from > to;

  const applyCustom = (e: React.FormEvent) => {
    e.preventDefault();
    if (customInvalid) return;
    onChoose({ key: "custom", from, to });
  };

  return (
    <section aria-label="Période" className="flex flex-wrap items-center gap-2">
      {RANGE_KEYS.filter((k) => k !== "custom").map((k) => (
        <PlasticButton key={k} active={range.key === k} aria-pressed={range.key === k} onClick={() => onChoose({ key: k })}>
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
      {span && (
        <p className={`${MONO} w-full text-[0.875rem] text-[#2b0f6b]`}>
          <span style={{ color: PINK }}>▶</span> <b>{span.label}</b> · {fmtSpan(span.start, span.end)}
          <span className="text-[#4a4566]"> · comparé à {fmtSpan(span.prevStart, span.prevEnd)}</span>
        </p>
      )}
    </section>
  );
}

/** État de synchronisation pour la barre de titre. */
export function SyncStatus({ loading, generatedAt }: { loading: boolean; generatedAt?: number }) {
  /* Fait vivre le « maj il y a … ». */
  const [, tick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => tick((n) => n + 1), 15_000);
    return () => window.clearInterval(id);
  }, []);
  if (loading) return <span className="animate-pulse font-bold whitespace-nowrap text-[#ffd1ee]">◌ SYNCHRONISATION…</span>;
  if (generatedAt) return <span className="whitespace-nowrap">maj {fmtAgo(generatedAt)}</span>;
  return null;
}

/** Avertissements globaux (historique limité, source absente…). */
export function Notices({ notices }: { notices?: string[] }) {
  if (!notices?.length) return null;
  return (
    <ul className="space-y-1.5">
      {notices.map((n) => (
        <li
          key={n}
          className={`${MONO} rounded-lg border-2 border-[#e9c46a] bg-[#fff8dc] px-3 py-2 text-[0.875rem] text-[#5c4300] shadow-[3px_3px_0_rgba(24,12,58,0.18)]`}
        >
          ⚠ {n}
        </li>
      ))}
    </ul>
  );
}
