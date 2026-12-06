/* ============================================================
   Fermeture des fêtes 2026 : calendrier commun
   ------------------------------------------------------------
   Lu par la fenêtre de l'accueil (FERMETURE_FETES.EXE), par la
   notice qui s'ouvre à l'ajout au panier et par le panier lui-même,
   pour que les trois disent la même chose au même moment.

   Deux phases :
     « before »  jusqu'au 19 déc. inclus : les commandes restent
                 ouvertes jusqu'au 20 déc., la boutique fermera
                 ensuite et reprendra le 4 janv. 2027 ;
     « closed »  du 20 déc. au 3 janv. inclus : la boutique est
                 fermée, les commandes sont toujours encaissées,
                 les expéditions reprennent à partir du 4 janv.
   Plus rien ne s'affiche à partir du 4 janv. 2027 00:00.

   Décision prise côté visiteur, après hydratation : les pages sont
   servies en statique, un test au rendu serveur figerait la réponse
   au moment du build. `?fetes=avant` / `?fetes=pendant` forcent une
   phase pour vérifier l'affichage sur un déploiement de prévisualisation.
   ============================================================ */

/** Début de la fermeture : 20 déc. 2026 00:00, heure de Paris (UTC+1 en hiver). */
export const HOLIDAY_CLOSED_FROM = Date.parse("2026-12-20T00:00:00+01:00");
/** Reprise des expéditions : 4 janv. 2027 00:00, heure de Paris. */
export const HOLIDAY_REOPEN = Date.parse("2027-01-04T00:00:00+01:00");

export type HolidayPhase = "before" | "closed";

/** Phase en cours, ou `null` hors période. À n'appeler que dans le navigateur. */
export function holidayPhase(): HolidayPhase | null {
  const forced = new URLSearchParams(window.location.search).get("fetes");
  if (forced === "avant") return "before";
  if (forced === "pendant") return "closed";
  const now = Date.now();
  if (now >= HOLIDAY_REOPEN) return null;
  return now >= HOLIDAY_CLOSED_FROM ? "closed" : "before";
}

/* La fenêtre de l'accueil et la notice du panier partagent cet accusé de
   lecture : qui a fermé l'une a lu le message, l'autre ne le lui
   remontre pas sans nouvelle raison (un ajout au panier). Il est propre à
   la phase, si bien que le passage à « closed » le 20 décembre remontre le
   nouveau message. sessionStorage et non localStorage : l'information
   revient à la visite suivante. */
const ACK_KEY = "lilog-fetes-lu";

export function readHolidayAck(phase: HolidayPhase): boolean {
  try {
    return sessionStorage.getItem(ACK_KEY) === phase;
  } catch {
    /* Stockage bloqué (navigation privée stricte) : on considère non lu. */
    return false;
  }
}

export function writeHolidayAck(phase: HolidayPhase) {
  try {
    sessionStorage.setItem(ACK_KEY, phase);
  } catch {
    /* Rien à faire : l'état local du composant prend le relais. */
  }
}
