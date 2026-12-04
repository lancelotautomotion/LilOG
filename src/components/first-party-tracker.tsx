"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { useReportWebVitals } from "next/web-vitals";
import { firstPartyEnabled, sendFirstParty } from "@/lib/analytics";

/* ══════════════════════════════════════════════════════════════
   FIRST_PARTY_TRACKER — pages vues, présence, Core Web Vitals

   Monté par le layout uniquement quand le stockage est configuré
   (sinon il n'existe pas dans la page). Trois relevés, tous envoyés
   par sendBeacon, sans cookie ni stockage (voir @/lib/analytics) :

   • une PAGE VUE à chaque changement de chemin ;
   • un BATTEMENT par minute tant que l'onglet est visible et que la
     visiteuse a bougé dans les 30 dernières minutes : c'est ce qui la
     garde dans « visiteurs en direct » pendant qu'elle lit une fiche ;
   • les WEB VITALS (LCP, INP, CLS, TTFB) du chargement, regroupés en
     un seul envoi quand la page passe en arrière-plan.

   Volontairement sans useSearchParams : l'appeler dans le layout
   racine basculerait tout le site en rendu dynamique.
   ══════════════════════════════════════════════════════════════ */

const HEARTBEAT_MS = 60_000;
const IDLE_AFTER_MS = 30 * 60_000;
const VITALS = new Set(["LCP", "INP", "CLS", "TTFB"]);

let lastActivity = Date.now();
const markActive = () => {
  lastActivity = Date.now();
};

/* Mesures en attente, renvoyées d'un bloc à la mise en arrière-plan.
   Fonction de module : useReportWebVitals rappelle le callback à chaque
   changement de référence, ce qui dupliquerait les mesures. */
let pendingVitals: Record<string, number> = {};
let vitalsPath = "";

function collectVital(metric: { name: string; value: number }) {
  if (!VITALS.has(metric.name)) return;
  if (!vitalsPath) vitalsPath = location.pathname;
  pendingVitals[metric.name] = metric.value;
}

function flushVitals() {
  const entries = Object.entries(pendingVitals);
  if (entries.length === 0 || !firstPartyEnabled()) return;
  pendingVitals = {};
  /* Le chemin du chargement mesuré, pas celui où l'on se trouve au moment
     de partir : les vitals décrivent la page d'arrivée. */
  const path = vitalsPath || location.pathname;
  if (!navigator.sendBeacon) return;
  navigator.sendBeacon("/api/t", JSON.stringify({ e: "wv", p: path, m: entries }));
}

export function FirstPartyTracker() {
  const pathname = usePathname();

  useReportWebVitals(collectVital);

  useEffect(() => {
    markActive();
    sendFirstParty("pv");
  }, [pathname]);

  useEffect(() => {
    const beat = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastActivity > IDLE_AFTER_MS) return;
      sendFirstParty("hb");
    }, HEARTBEAT_MS);

    const onHidden = () => {
      if (document.visibilityState === "hidden") flushVitals();
    };
    const opts = { passive: true } as const;
    window.addEventListener("pointerdown", markActive, opts);
    window.addEventListener("keydown", markActive, opts);
    window.addEventListener("scroll", markActive, opts);
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", flushVitals);

    return () => {
      window.clearInterval(beat);
      window.removeEventListener("pointerdown", markActive);
      window.removeEventListener("keydown", markActive);
      window.removeEventListener("scroll", markActive);
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", flushVitals);
    };
  }, []);

  return null;
}
