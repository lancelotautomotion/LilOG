/* ══════════════════════════════════════════════════════════════
   Chronologie des coûts : quel coût s'applique à une vente datée ?

   Le registre est en ajout seul ; ce module en déduit, pour chaque
   variante, une suite de périodes de validité. Règles :

   • la toute première saisie vaut aussi pour le passé : avant elle, le
     coût était inconnu, pas différent. Une vente antérieure prend donc
     ce coût, signalée « saisi après la vente » ;
   • une « correction » ou un « lot » corrige l'erreur ou précise le
     coût de la période en cours : il la remplace en entier, ventes
     passées comprises ;
   • une « saisie » alors qu'un coût existait est un nouveau coût, valable
     à partir de sa date seulement : les ventes déjà faites gardent
     l'ancien. C'est la seule façon de changer le passé… en ne le
     changeant pas.
   Résultat déterministe : mêmes saisies, même coût, quel que soit le
   moment du calcul.
   ══════════════════════════════════════════════════════════════ */

export interface CostEvent {
  /** Ordre d'enregistrement (identifiant croissant de la base). */
  seq: number;
  cents: number;
  reason: "saisie" | "correction" | "lot";
  recordedAt: number;
}

export interface CostSegment {
  /** Début de validité ; -Infinity pour la première période. */
  from: number;
  cents: number;
}

export interface CostTimeline {
  segments: CostSegment[];
  /** Date de la toute première saisie. */
  firstRecordedAt: number;
}

export function buildTimeline(events: readonly CostEvent[]): CostTimeline | null {
  if (events.length === 0) return null;
  const sorted = [...events].sort((a, b) => a.recordedAt - b.recordedAt || a.seq - b.seq);
  const segments: CostSegment[] = [];
  for (const e of sorted) {
    if (segments.length === 0) segments.push({ from: -Infinity, cents: e.cents });
    else if (e.reason === "saisie") segments.push({ from: e.recordedAt, cents: e.cents });
    else segments[segments.length - 1] = { ...segments[segments.length - 1], cents: e.cents };
  }
  return { segments, firstRecordedAt: sorted[0].recordedAt };
}

export interface CostAt {
  cents: number;
  /** Le coût a été saisi après la date demandée (inconnu à ce moment-là). */
  backfilled: boolean;
}

/** Coût unitaire en vigueur à l'instant `t`. */
export function costAt(timeline: CostTimeline | null, t: number): CostAt | null {
  if (!timeline) return null;
  let cents = timeline.segments[0].cents;
  for (const s of timeline.segments) {
    if (s.from <= t) cents = s.cents;
    else break;
  }
  return { cents, backfilled: t < timeline.firstRecordedAt };
}

/** Coût courant (le plus récent en vigueur). */
export function currentCost(timeline: CostTimeline | null): number | null {
  return timeline ? timeline.segments[timeline.segments.length - 1].cents : null;
}
