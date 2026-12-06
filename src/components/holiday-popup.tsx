"use client";

/* ============================================================
   FERMETURE_FETES.EXE : fenêtre de l'accueil
   ------------------------------------------------------------
   Annonce la fermeture des fêtes, page d'accueil seulement,
   pendant la période de `@/lib/holidays` :
     avant le 20 déc.   les commandes restent ouvertes jusqu'au
                        20 déc., reprise de l'activité le 4 janv. ;
     20 déc. → 3 janv.  boutique fermée, commandes toujours
                        encaissées, expéditions dès le 4 janv.
   Une fois fermée, elle ne revient pas de la visite (accusé en
   sessionStorage, partagé avec la notice du panier).

   Même habillage que les autres fenêtres du site : cadre
   #b8b4cc, barre de titre violette, papier millimétré, VT323
   pour l'afficheur. Le « × », Échap et un clic sur le voile
   ferment pour de vrai.
   ============================================================ */

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useLanguage } from "@/lib/i18n-context";
import { useHydrated } from "@/lib/stored";
import { holidayPhase, readHolidayAck, writeHolidayAck } from "@/lib/holidays";
import { ChromeStar, GemSticker } from "@/components/contact/stickers";
import {
  GRID_BG,
  HARD_SHADOW,
  LCD,
  MONO,
  PINK,
  PLASTIC,
  PLASTIC_FACE,
  PLASTIC_PRESS,
  VIOLET_BAR,
} from "@/components/y2k/kit";

const GOLD: [string, string, string] = ["#fff5b0", "#ffd23f", "#a86c00"];
const HEART: [string, string, string] = ["#FFC0DF", "#EE4B96", "#B3155A"];

const POP_CSS = `
@keyframes lhpBob{
  0%,100%{transform:translate3d(0,0,0) rotate(var(--r,0deg)) scale(1)}
  50%{transform:translate3d(0,-7%,0) rotate(calc(var(--r,0deg) + 6deg)) scale(1.05)}
}
.lhp-strass{position:absolute;pointer-events:none;animation:lhpBob 7s ease-in-out infinite;filter:drop-shadow(0 3px 4px rgba(30,36,48,.35))}
@keyframes lhpIn{from{opacity:0;transform:translateY(14px) scale(.97)}to{opacity:1;transform:none}}
.lhp-in{animation:lhpIn 260ms ease-out both}
@keyframes lhpVeil{from{opacity:0}to{opacity:1}}
.lhp-veil{animation:lhpVeil 200ms ease-out both}
@media (prefers-reduced-motion: reduce){
  .lhp-strass{animation:none;transform:rotate(var(--r,0deg))}
  .lhp-in,.lhp-veil{animation:none}
}
`;

/** Strass collés sur les coins de la fenêtre, jamais sur ses commandes. */
const STRASS = [
  { cls: "-top-5 -left-4 h-11 w-11", r: "-14deg", d: "7s", node: <ChromeStar uid="hlp-chrome" /> },
  { cls: "-top-3 left-[38%] h-7 w-7", r: "10deg", d: "8.2s", node: <GemSticker uid="hlp-star-a" shape="star" hue={GOLD} /> },
  { cls: "top-[42%] -right-4 h-8 w-8", r: "14deg", d: "6.4s", node: <GemSticker uid="hlp-heart-a" shape="heart" hue={HEART} /> },
  { cls: "top-[58%] -left-4 h-7 w-7", r: "-8deg", d: "9s", node: <GemSticker uid="hlp-star-b" shape="star" hue={GOLD} /> },
  { cls: "-right-4 -bottom-5 h-11 w-11", r: "-12deg", d: "8.6s", node: <GemSticker uid="hlp-star-c" shape="star" hue={GOLD} /> },
];

export function HolidayPopup() {
  const { t } = useLanguage();
  const h = t.holidays;
  const hydrated = useHydrated();
  const [closed, setClosed] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);

  /* Décidé après hydratation seulement : la page est servie en statique,
     la date et l'accusé de lecture n'existent que dans le navigateur. */
  const phase = hydrated ? holidayPhase() : null;
  const open = !!phase && !closed && !readHolidayAck(phase);

  const close = () => {
    setClosed(true);
    if (phase) writeHolidayAck(phase);
  };

  useEffect(() => {
    if (!open || !phase) return;
    /* Le focus entre dans la fenêtre (lecteurs d'écran, clavier) sans
       poser d'anneau sur le « × » à chaque arrivée. */
    dialogRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setClosed(true);
      writeHolidayAck(phase);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, phase]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[160] flex items-center justify-center p-6">
      <style>{POP_CSS}</style>

      {/* Voile : un clic à côté ferme la fenêtre. */}
      <div aria-hidden className="lhp-veil absolute inset-0 bg-[#1a0f3a]/55 backdrop-blur-[2px]" onClick={close} />

      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="lhp-title"
        aria-describedby="lhp-body"
        ref={dialogRef}
        tabIndex={-1}
        className="lhp-in relative w-full max-w-[25rem] outline-none"
      >
        <div className={`overflow-hidden rounded-2xl border-2 border-[#b8b4cc] bg-[#f0f0f5] ${HARD_SHADOW}`}>
          {/* ── Barre de titre ── */}
          <div
            className="flex items-center gap-2 border-b-2 border-[#2a1370] px-2.5 py-2 select-none"
            style={{ background: VIOLET_BAR }}
          >
            <span
              className={`${MONO} min-w-0 flex-1 truncate text-[0.875rem] font-bold tracking-[0.1em] text-white uppercase [text-shadow:0_1px_2px_rgba(0,0,0,0.45)]`}
            >
              <span aria-hidden>🎄 </span>FERMETURE_FETES.EXE
            </span>
            <button
              type="button"
              onClick={close}
              aria-label={t.ui.close}
              title={t.ui.close}
              className={`grid h-6 w-7 shrink-0 place-items-center rounded-md border border-[#c6c2d8] ${PLASTIC_FACE} text-[0.875rem] leading-none font-bold text-[#262626] ${PLASTIC} ${PLASTIC_PRESS}`}
            >
              ×
            </button>
          </div>

          {/* ── Corps ── */}
          <div className="px-5 pt-6 pb-5 text-center" style={GRID_BG}>
            {/* Afficheur : encre noire sur écran clair encastré. */}
            <div className="rounded-lg border-2 border-t-[#8f8aa6] border-r-white border-b-white border-l-[#8f8aa6] bg-white/80 px-3 pt-3 pb-2">
              <h2
                id="lhp-title"
                className={`${LCD} text-[1.75rem] leading-[0.95] tracking-[0.04em] text-black uppercase sm:text-[2.125rem] sm:tracking-[0.06em]`}
              >
                {h.title}
              </h2>
              <p
                className={`${LCD} mt-1 text-[2.75rem] leading-[0.9] whitespace-nowrap sm:text-[3.25rem]`}
                style={{ color: PINK }}
              >
                {h.range}
              </p>
            </div>

            <p id="lhp-body" className={`${MONO} mt-4 text-[0.9375rem] leading-snug font-bold text-[#2b2340]`}>
              {phase === "closed" ? h.closed : h.before}
            </p>

            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={close}
                className={`${MONO} rounded-full border border-[#c6c2d8] px-4 py-2.5 text-[0.875rem] font-bold tracking-[0.1em] text-[#262626] uppercase ${PLASTIC_FACE} ${PLASTIC} ${PLASTIC_PRESS}`}
              >
                {h.ok}
              </button>
              <Link
                href="/catalogue"
                onClick={close}
                className={`${MONO} inline-flex items-center gap-2 rounded-full border border-[#a8004f] px-4 py-2.5 text-[0.875rem] font-bold tracking-[0.1em] text-white uppercase ${PLASTIC} ${PLASTIC_PRESS}`}
                style={{ color: "#fff", background: `linear-gradient(180deg, #ff5ec4 0%, ${PINK} 100%)` }}
              >
                {h.cta} →
              </Link>
            </div>
          </div>
        </div>

        {STRASS.map((s, i) => (
          <span
            key={i}
            aria-hidden
            className={`lhp-strass z-10 ${s.cls}`}
            style={{ ["--r" as string]: s.r, animationDuration: s.d, animationDelay: `${-i * 1.3}s` }}
          >
            {s.node}
          </span>
        ))}
      </div>
    </div>
  );
}
