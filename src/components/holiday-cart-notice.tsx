"use client";

/* ============================================================
   Notice « fermeture des fêtes » liée au panier
   ------------------------------------------------------------
   Petite fenêtre non bloquante, posée sous la navigation (près
   de l'icône du panier), pendant la période de `@/lib/holidays`.
   Elle s'ouvre :
     • à chaque ajout d'une pièce expédiée, d'où qu'il vienne
       (l'ajout est annoncé par CartProvider, voir
       CART_ADDED_EVENT) ;
     • à l'arrivée sur le site si le panier contient déjà une
       pièce expédiée, tant que le message n'a pas été lu dans
       la visite (accusé partagé avec FERMETURE_FETES.EXE).
   Jamais sur le panier ni le paiement, qui ont leur propre
   encart, ni sur l'accueil hors ajout : la fenêtre de l'accueil
   dit déjà la même chose. Une carte cadeau seule ne la déclenche
   pas : elle part par e-mail, la pause des expéditions ne la
   concerne pas.
   ============================================================ */

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useLanguage } from "@/lib/i18n-context";
import { CART_ADDED_EVENT, useCart, type CartAddedDetail } from "@/lib/cart-context";
import { useHydrated } from "@/lib/stored";
import { holidayPhase, readHolidayAck, writeHolidayAck } from "@/lib/holidays";
import type { CartLine } from "@/lib/shopify/types";
import { HARD_SHADOW, MONO, PLASTIC, PLASTIC_FACE, PLASTIC_PRESS, VIOLET_BAR } from "@/components/y2k/kit";

/** Pages qui affichent déjà l'information à leur façon. */
const QUIET_PATHS = ["/cart", "/checkout"];

/* Sous la navigation fixe (dont la hauteur varie avec la largeur), et sous
   le bandeau de l'accueil quand il est monté (`--lhb-h`, 0 ailleurs).
   z-75 : au-dessus de la navigation (50) et du bouton FILTRES.EXE (70),
   sous le menu (80) et le tiroir des filtres (85). */
const NOTICE_CSS = `
.lhn-pop{position:fixed;z-index:75;left:.75rem;right:.75rem;top:calc(76px + var(--lhb-h, 0px) + env(safe-area-inset-top))}
@media (min-width:640px){.lhn-pop{left:auto;right:1.5rem;width:23rem}}
@media (min-width:768px){.lhn-pop{top:calc(100px + var(--lhb-h, 0px))}}
@keyframes lhnIn{from{opacity:0;transform:translateY(-8px)}to{opacity:1;transform:none}}
.lhn-in{animation:lhnIn 220ms ease-out both}
@media (prefers-reduced-motion: reduce){ .lhn-in{animation:none} }
`;

const isShipped = (l: CartLine) => !l.isGiftCard && l.requiresShipping;

export function HolidayCartNotice() {
  const { t } = useLanguage();
  const h = t.holidays;
  const { cart, loaded } = useCart();
  const pathname = usePathname();
  const hydrated = useHydrated();
  /* Dernier ajout : la page où il a eu lieu et les déclinaisons ajoutées.
     La notice d'ajout reste attachée à cette page. */
  const [added, setAdded] = useState<{ path: string; ids: string[] } | null>(null);
  const [closed, setClosed] = useState(false);

  useEffect(() => {
    const onAdded = (e: Event) => {
      const detail = (e as CustomEvent<CartAddedDetail>).detail;
      setAdded({ path: window.location.pathname, ids: detail?.variantIds ?? [] });
      setClosed(false);
    };
    window.addEventListener(CART_ADDED_EVENT, onAdded);
    return () => window.removeEventListener(CART_ADDED_EVENT, onAdded);
  }, []);

  const phase = hydrated ? holidayPhase() : null;
  const lines = loaded ? (cart?.lines ?? []) : [];
  const quiet = QUIET_PATHS.some((p) => pathname?.startsWith(p));

  const justAdded =
    !!added && added.path === pathname && lines.some((l) => added.ids.includes(l.variantId) && isShipped(l));
  const alreadyIn = !!phase && pathname !== "/" && lines.some(isShipped) && !readHolidayAck(phase);
  const visible = !!phase && !closed && !quiet && (justAdded || alreadyIn);

  const close = () => {
    setClosed(true);
    setAdded(null);
    if (phase) writeHolidayAck(phase);
  };

  return (
    /* La région vivante existe en permanence, vide : un lecteur d'écran
       n'annonce que ce qui apparaît DANS une région déjà présente. */
    <div role="status" aria-live="polite" className={visible ? "lhn-pop" : "sr-only"}>
      <style>{NOTICE_CSS}</style>
      {visible && (
        <div className={`lhn-in overflow-hidden rounded-xl border-2 border-[#b8b4cc] bg-[#f0f0f5] ${HARD_SHADOW}`}>
          <div
            className="flex items-center gap-2 border-b-2 border-[#2a1370] px-2.5 py-1.5 select-none"
            style={{ background: VIOLET_BAR }}
          >
            <span
              className={`${MONO} min-w-0 flex-1 truncate text-[0.8125rem] font-bold tracking-[0.1em] text-white uppercase [text-shadow:0_1px_2px_rgba(0,0,0,0.45)]`}
            >
              <span aria-hidden>🎄 </span>
              {h.title}
            </span>
            <button
              type="button"
              onClick={close}
              aria-label={t.ui.close}
              title={t.ui.close}
              className={`grid h-7 w-8 shrink-0 place-items-center rounded-md border border-[#c6c2d8] ${PLASTIC_FACE} text-[1rem] leading-none font-bold text-[#262626] ${PLASTIC} ${PLASTIC_PRESS}`}
            >
              ×
            </button>
          </div>
          <p className={`${MONO} m-0 px-3 py-2.5 text-[0.8125rem] leading-snug font-bold text-[#2b2340]`}>
            {phase === "closed" ? h.closed : h.before}
          </p>
        </div>
      )}
    </div>
  );
}
