"use client";

import { useLayoutEffect } from "react";
import { usePathname } from "next/navigation";
import { GoogleAnalytics } from "@next/third-parties/google";
import { isAdminPath } from "@/lib/admin-path";
import { useConsent } from "@/lib/consent";
import { useHydrated } from "@/lib/stored";

/* ══════════════════════════════════════════════════════════════
   Google Analytics, derrière le bandeau de cookies

   Jusqu'ici gtag.js se chargeait pour tout le monde, en « Consent
   Mode » refusé : Google reçoit alors des pings anonymes avant tout
   accord. Pour la CNIL, la mesure d'audience qui n'est pas exemptée
   suppose un accord préalable : on ne charge donc plus du tout le
   script tant que la catégorie « mesure d'audience » n'est pas
   accordée, comme pour le pixel Meta.

   Le script `consent-default` du layout reste en place : il pose le
   dataLayer en « denied » puis rejoue le choix enregistré, de sorte
   que gtag démarre avec le bon consentement quand il est enfin chargé.

   `useConsent` vaut null pendant l'hydratation, y compris pour qui a
   déjà accepté : on attend le montage pour ne pas charger puis
   décharger le script.
   ══════════════════════════════════════════════════════════════ */
/* ── Pas de mesure sur /admin ─────────────────────────────────────────
   Le tableau de bord n'est pas une page de la boutique : le compter
   gonflait les « Vues » de Google Analytics de chaque consultation de
   l'admin. Arrivé directement sur /admin, gtag n'est jamais chargé.
   Arrivé depuis la boutique, où il tourne déjà, il ne peut plus être
   déchargé : le drapeau officiel `ga-disable-<ID>` lui interdit alors
   d'envoyer quoi que ce soit, puis le rend au retour sur la boutique.
   Posé en layout effect, avant que gtag ne traite le changement d'URL. */
export function ConsentGatedAnalytics({ gaId }: { gaId: string }) {
  const hydrated = useHydrated();
  const consent = useConsent();
  const onAdmin = isAdminPath(usePathname());

  useLayoutEffect(() => {
    (window as unknown as Record<string, unknown>)[`ga-disable-${gaId}`] = onAdmin;
  }, [gaId, onAdmin]);

  if (!hydrated || consent?.analytics !== true || onAdmin) return null;
  return <GoogleAnalytics gaId={gaId} />;
}
