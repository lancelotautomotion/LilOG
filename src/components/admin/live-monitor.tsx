"use client";

import { useEffect, useState } from "react";
import { LCD, MATRIX, MONO, NEON } from "@/components/y2k/kit";
import { Panel, Screen, fmtAgo } from "@/components/admin/ui";
import { CHANNEL_LABELS } from "@/lib/dashboard/sources";
import type { LivePayload, SectionState } from "@/lib/dashboard/types";

/* ══════════════════════════════════════════════════════════════
   LIVE_MONITOR.EXE — sessions actives sur les 5 dernières minutes

   Interroge /api/admin/live toutes les 15 s, et seulement quand
   l'onglet est visible : un tableau de bord oublié dans un onglet
   ne consomme rien.
   ══════════════════════════════════════════════════════════════ */

const POLL_MS = 15_000;

type LiveData = Extract<LivePayload["state"], { status: "ok" }>["data"];

function flag(code: string): string {
  if (!/^[A-Z]{2}$/.test(code)) return "🌐";
  return String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

function prettyPath(path: string): string {
  let p = path;
  try {
    p = decodeURIComponent(path);
  } catch {
    /* chemin mal encodé : affiché tel quel */
  }
  if (p === "/") return "Accueil";
  if (p.startsWith("/products/")) return `Fiche · ${p.slice(10)}`;
  if (p.startsWith("/category/")) return `Rayon · ${p.slice(10)}`;
  if (p === "/cart") return "Panier";
  return p;
}

export function LiveMonitor() {
  const [state, setState] = useState<SectionState<LiveData> | undefined>();
  const [at, setAt] = useState<number | null>(null);
  const [, tick] = useState(0);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/api/admin/live", { cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        const json = (await res.json()) as LivePayload;
        if (cancelled) return;
        setState(json.state);
        setAt(json.at);
      } catch {
        if (!cancelled) setState({ status: "error", message: "Flux direct injoignable, nouvel essai dans 15 s." });
      }
    };

    load();
    const timer = window.setInterval(load, POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") load();
    };
    document.addEventListener("visibilitychange", onVisible);
    /* Fait vivre le « mis à jour il y a … ». */
    const clock = window.setInterval(() => tick((n) => n + 1), 5_000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.clearInterval(clock);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  return (
    <Panel title="LIVE_MONITOR.EXE — En direct" icon="📡" state={state}>
      {(d) => (
        <div className="space-y-3">
          <Screen>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className={`${MONO} flex items-center gap-2 text-[0.8125rem] font-bold tracking-[0.14em] uppercase`} style={{ color: NEON }}>
                  <span className="relative flex h-2.5 w-2.5">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-75" style={{ background: NEON }} />
                    <span className="relative inline-flex h-2.5 w-2.5 rounded-full" style={{ background: NEON }} />
                  </span>
                  Live · 5 min
                </p>
                <p className={`${LCD} mt-1 text-[4.5rem] leading-[0.9]`} style={{ color: MATRIX, textShadow: `0 0 12px ${MATRIX}66` }}>
                  {d.active}
                </p>
                <p className={`${MONO} text-[0.875rem]`} style={{ color: "#b9f5d4" }}>
                  visiteur{d.active > 1 ? "s" : ""} actif{d.active > 1 ? "s" : ""}
                </p>
              </div>
              <div className={`${MONO} text-right text-[0.8125rem]`} style={{ color: "#9d93c9" }}>
                {at && <p className="whitespace-nowrap">maj {fmtAgo(at)}</p>}
                <div className="mt-2 space-y-0.5">
                  {d.countries.map((c) => (
                    <p key={c.code} style={{ color: "#e6e0ff" }}>
                      {flag(c.code)} {c.code === "--" ? "inconnu" : c.code} <b style={{ color: MATRIX }}>{c.count}</b>
                    </p>
                  ))}
                </div>
              </div>
            </div>
          </Screen>

          <div>
            <p className={`${MONO} mb-1 text-[0.8125rem] font-bold tracking-[0.1em] text-[#5b2fb8] uppercase`}>
              En train de regarder
            </p>
            {d.pages.length === 0 ? (
              <p className={`${MONO} text-[0.875rem] text-[#6b6785]`}>Personne pour l&apos;instant.</p>
            ) : (
              <ul className={`${MONO} space-y-1 text-[0.875rem]`}>
                {d.pages.map((p) => (
                  <li key={p.path} className="flex items-center justify-between gap-2 rounded-md bg-white/70 px-2 py-1">
                    <a href={p.path} target="_blank" rel="noreferrer" className="truncate text-[#1e1640] hover:underline">
                      {prettyPath(p.path)}
                    </a>
                    <b className="shrink-0 text-[#c2185b]">{p.count}</b>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {d.channels.length > 0 && (
            <div>
              <p className={`${MONO} mb-1 text-[0.8125rem] font-bold tracking-[0.1em] text-[#5b2fb8] uppercase`}>
                Arrivé·es par
              </p>
              <div className="flex flex-wrap gap-1.5">
                {d.channels.map((c) => (
                  <span
                    key={c.channel}
                    className={`${MONO} rounded-full border border-[#c6c2d8] bg-white px-2.5 py-0.5 text-[0.8125rem]`}
                  >
                    {CHANNEL_LABELS[c.channel]} <b className="text-[#7147d4]">{c.count}</b>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}
