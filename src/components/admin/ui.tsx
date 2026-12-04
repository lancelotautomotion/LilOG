"use client";

import {
  BEVEL_IN,
  GRID_BG,
  LCD,
  MONO,
  PINK,
  PLASTIC,
  PLASTIC_FACE,
  PLASTIC_PRESS,
  WindowFrame,
} from "@/components/y2k/kit";
import { resizedImage } from "@/lib/shopify/image-url";
import type { SectionState } from "@/lib/dashboard/types";

/* ══════════════════════════════════════════════════════════════
   Briques du tableau de bord CEO : la même langue que le reste du
   site (fenêtres violettes, plastique, écrans LCD), au service de
   chiffres lisibles d'un coup d'œil.
   ══════════════════════════════════════════════════════════════ */

export const GOOD = "#0d8a4f";
export const BAD = "#d3164a";
export const SCREEN = "#120b2e";

/* ── Formats ─────────────────────────────────────────────────────────── */

const intFmt = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 0 });
const decFmt = new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const pctFmt = new Intl.NumberFormat("fr-FR", { style: "percent", maximumFractionDigits: 1 });

export function fmtMoney(v: number | null | undefined, currency = "EUR", cents = false): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return new Intl.NumberFormat("fr-FR", {
    style: "currency",
    currency,
    maximumFractionDigits: cents || Math.abs(v) < 100 ? 2 : 0,
    minimumFractionDigits: cents || Math.abs(v) < 100 ? 2 : 0,
  }).format(v);
}

export const fmtInt = (v: number | null | undefined) =>
  v === null || v === undefined || !Number.isFinite(v) ? "—" : intFmt.format(v);
export const fmtDec = (v: number | null | undefined) =>
  v === null || v === undefined || !Number.isFinite(v) ? "—" : decFmt.format(v);
export const fmtPct = (v: number | null | undefined) =>
  v === null || v === undefined || !Number.isFinite(v) ? "—" : pctFmt.format(v);

export function fmtAgo(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return `il y a ${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `il y a ${m} min`;
  const h = Math.round(m / 60);
  if (h < 48) return `il y a ${h} h`;
  return `il y a ${Math.round(h / 24)} j`;
}

export function fmtDateTime(ms: number): string {
  return new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Europe/Paris",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(ms);
}

/* ── Évolution vs période précédente ─────────────────────────────────── */

/**
 * `relative` : écart en % (montants, volumes). `points` : écart en points
 * (taux — passer de 2 % à 3 % de conversion, c'est +1 pt, pas +50 %).
 * `better` : sens dans lequel l'évolution est une bonne nouvelle.
 */
export function Delta({
  value,
  prev,
  mode = "relative",
  better = "up",
  size = "md",
}: {
  value: number | null | undefined;
  prev: number | null | undefined;
  mode?: "relative" | "points";
  better?: "up" | "down";
  size?: "sm" | "md";
}) {
  const base = `${MONO} inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-bold whitespace-nowrap ${
    size === "sm" ? "text-[0.8125rem]" : "text-[0.875rem]"
  }`;
  if (value === null || value === undefined || prev === null || prev === undefined) {
    return (
      <span className={`${base} border-[#d6d2e6] text-[#8a86a0]`} title="Pas de point de comparaison">
        — vs préc.
      </span>
    );
  }
  let diff: number;
  let label: string;
  if (mode === "points") {
    diff = (value - prev) * 100;
    label = `${diff > 0 ? "+" : diff < 0 ? "−" : "±"}${decFmt.format(Math.abs(diff))} pt`;
  } else {
    if (prev === 0) {
      return value === 0 ? (
        <span className={`${base} border-[#d6d2e6] text-[#8a86a0]`}>= stable</span>
      ) : (
        <span className={`${base} border-[#bfe3cf] bg-[#ecfaf2]`} style={{ color: better === "up" ? GOOD : BAD }}>
          ★ nouveau
        </span>
      );
    }
    diff = ((value - prev) / Math.abs(prev)) * 100;
    label = `${diff > 0 ? "+" : diff < 0 ? "−" : "±"}${Math.abs(diff) >= 100 ? intFmt.format(Math.abs(diff)) : decFmt.format(Math.abs(diff))} %`;
  }
  if (Math.abs(diff) < 0.05) {
    return <span className={`${base} border-[#d6d2e6] text-[#6b6785]`}>= stable</span>;
  }
  const good = (diff > 0) === (better === "up");
  return (
    <span
      className={`${base} ${good ? "border-[#bfe3cf] bg-[#ecfaf2]" : "border-[#f4c4d2] bg-[#fff0f4]"}`}
      style={{ color: good ? GOOD : BAD }}
      title={`Période précédente : ${mode === "points" ? fmtPct(prev) : fmtDec(prev)}`}
    >
      {diff > 0 ? "▲" : "▼"} {label}
    </span>
  );
}

/* ── Courbe ──────────────────────────────────────────────────────────── */

export function Sparkline({
  series,
  prevSeries = [],
  color = PINK,
  height = 40,
  label,
}: {
  series: number[];
  prevSeries?: number[];
  color?: string;
  height?: number;
  label?: string;
}) {
  const n = Math.max(series.length, prevSeries.length, 2);
  const max = Math.max(...series, ...prevSeries, 0) || 1;
  const W = 100;
  const H = 30;
  const toPath = (s: number[]) =>
    s
      .map((v, i) => `${i === 0 ? "M" : "L"}${((i / (n - 1)) * W).toFixed(2)},${(H - (v / max) * (H - 3) - 1.5).toFixed(2)}`)
      .join(" ");
  const cur = toPath(series);
  const area = series.length > 1 ? `${cur} L${(((series.length - 1) / (n - 1)) * W).toFixed(2)},${H} L0,${H} Z` : "";
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      width="100%"
      height={height}
      role="img"
      aria-label={label ?? "Évolution sur la période"}
      className="block overflow-visible"
    >
      {prevSeries.length > 1 && (
        <path
          d={toPath(prevSeries)}
          fill="none"
          stroke="#9b97b5"
          strokeWidth={1.25}
          strokeDasharray="3 3"
          vectorEffect="non-scaling-stroke"
        />
      )}
      {area && <path d={area} fill={color} opacity={0.12} />}
      {series.length > 1 && (
        <path d={cur} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      )}
    </svg>
  );
}

/* ── Fenêtre de section ──────────────────────────────────────────────── */

export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`animate-pulse rounded-lg bg-[#dcd8ec] ${className}`} aria-hidden />;
}

export function SectionMessage({ tone, children }: { tone: "off" | "error"; children: React.ReactNode }) {
  return (
    <div
      role={tone === "error" ? "alert" : undefined}
      className={`${MONO} rounded-xl border-2 border-dashed p-4 text-[0.9375rem] leading-relaxed ${
        tone === "error" ? "border-[#f0a8bd] bg-[#fff4f7] text-[#8f1238]" : "border-[#cbc6e0] bg-white/70 text-[#4a4566]"
      }`}
    >
      <span className="mr-1.5 font-bold">{tone === "error" ? "⚠ ERREUR" : "○ SOURCE NON CONFIGURÉE"}</span>
      {children}
    </div>
  );
}

export function Notes({ notes }: { notes?: string[] }) {
  if (!notes?.length) return null;
  return (
    <ul className={`${MONO} mt-3 space-y-1 text-[0.8125rem] leading-snug text-[#6b6785]`}>
      {notes.map((n) => (
        <li key={n}>ⓘ {n}</li>
      ))}
    </ul>
  );
}

export function Panel<T>({
  title,
  icon,
  state,
  loading,
  className = "",
  skeleton,
  children,
}: {
  title: string;
  icon: string;
  /** undefined = premier chargement. */
  state: SectionState<T> | undefined;
  /** Rechargement en cours alors que des données (anciennes) sont affichées. */
  loading?: boolean;
  className?: string;
  skeleton?: React.ReactNode;
  children: (data: T) => React.ReactNode;
}) {
  return (
    <WindowFrame
      title={title}
      icon={icon}
      className={`min-w-0 ${className}`}
      bodyClassName={`relative p-3 sm:p-4 transition-opacity ${loading ? "opacity-60" : ""}`}
      bodyStyle={GRID_BG}
    >
      {!state ? (
        (skeleton ?? (
          <div className="space-y-3">
            <Skeleton className="h-6 w-1/2" />
            <Skeleton className="h-24" />
            <Skeleton className="h-6 w-2/3" />
          </div>
        ))
      ) : state.status === "unconfigured" ? (
        <SectionMessage tone="off">{state.message}</SectionMessage>
      ) : state.status === "error" ? (
        <SectionMessage tone="error">{state.message}</SectionMessage>
      ) : (
        <>
          {children(state.data)}
          <Notes notes={state.notes} />
        </>
      )}
    </WindowFrame>
  );
}

/* ── Petites briques ─────────────────────────────────────────────────── */

export function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`rounded-xl border-2 border-[#d6d2e6] bg-white p-3 shadow-[3px_3px_0_rgba(24,12,58,0.18)] ${className}`}>
      {children}
    </div>
  );
}

export function Label({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <p className={`${MONO} text-[0.8125rem] font-bold tracking-[0.1em] text-[#5b2fb8] uppercase ${className}`}>{children}</p>
  );
}

export function BigNumber({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <p className={`${LCD} text-[2.25rem] leading-none text-[#1e1640] ${className}`}>{children}</p>;
}

export function Screen({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`rounded-xl border-2 border-[#2a1370] p-3 ${BEVEL_IN} ${className}`} style={{ background: SCREEN }}>
      {children}
    </div>
  );
}

export function PlasticButton({
  active,
  children,
  className = "",
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean }) {
  return (
    <button
      type="button"
      {...rest}
      className={`${MONO} cursor-pointer rounded-lg border-2 px-3 py-1.5 text-[0.875rem] font-bold whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${PLASTIC} ${PLASTIC_PRESS} ${
        active ? "border-[#2a1370] bg-[#7147d4] text-white" : `border-[#c6c2d8] ${PLASTIC_FACE} text-[#262626]`
      } ${className}`}
    >
      {children}
    </button>
  );
}

export function Thumb({ src, alt }: { src: string | null; alt: string }) {
  if (!src) {
    return <span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-md border border-[#d6d2e6] bg-[#f4f2fb] text-[1rem]">👗</span>;
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- vignette 40 px servie par le CDN Shopify, déjà redimensionnée.
    <img
      src={resizedImage(src, 96)}
      alt={alt}
      width={40}
      height={40}
      loading="lazy"
      className="h-10 w-10 shrink-0 rounded-md border border-[#d6d2e6] object-cover"
    />
  );
}

/** Barre horizontale proportionnelle. */
export function Bar({ value, max, color = "#7147d4" }: { value: number; max: number; color?: string }) {
  const pct = max > 0 ? Math.max(value > 0 ? 2 : 0, (value / max) * 100) : 0;
  return (
    <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#e6e2f3]">
      <div className="h-full rounded-full" style={{ width: `${pct}%`, background: color }} />
    </div>
  );
}
