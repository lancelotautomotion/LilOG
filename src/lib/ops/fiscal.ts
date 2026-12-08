import { parisMidnight } from "@/lib/dashboard/periods";

/* ══════════════════════════════════════════════════════════════
   Régime de TVA, daté : passer du TTC encaissé au HT

   Aujourd'hui : micro-entreprise en franchise en base de TVA (CGI,
   art. 293 B). Aucune TVA n'est facturée : HT = TTC.

   Le jour où le régime change, on AJOUTE une période ci-dessous, sans
   toucher aux précédentes : les ventes passées restent calculées sous
   le régime de leur date. Régimes prévus :
   • "franchise" : pas de TVA ;
   • "normal"    : TVA sur le prix de vente (taux `rate`) ;
   • "marge"     : TVA sur la marge, propre aux biens d'occasion
                   (CGI, art. 297 A) : due sur (prix de vente − prix
                   d'achat) quand elle est positive. Sans coût d'achat
                   connu, elle ne se calcule pas — le HT reste inconnu
                   plutôt que deviné.
   ══════════════════════════════════════════════════════════════ */

export type RegimeKind = "franchise" | "normal" | "marge";

export interface FiscalPeriod {
  /** Premier jour d'application (AAAA-MM-JJ, heure de Paris). */
  from: string;
  kind: RegimeKind;
  /** Taux de TVA (0,20 pour 20 %). Sans objet en franchise. */
  rate: number;
  label: string;
}

export const FISCAL_PERIODS: FiscalPeriod[] = [
  { from: "2000-01-01", kind: "franchise", rate: 0, label: "Franchise en base de TVA (art. 293 B du CGI)" },
];

export function regimeAt(t: number, periods: readonly FiscalPeriod[] = FISCAL_PERIODS): FiscalPeriod {
  let current = periods[0];
  for (const p of periods) if (parisMidnight(p.from) <= t) current = p;
  return current;
}

export interface Untaxed {
  /** Montant hors taxe, en centimes ; null s'il ne peut pas être calculé. */
  htCents: number | null;
  vatCents: number | null;
}

/**
 * HT et TVA d'une vente de `ttcCents` (quantité comprise), pour un coût
 * d'achat total `costCents` (null : inconnu).
 */
export function untax(regime: FiscalPeriod, ttcCents: number, costCents: number | null): Untaxed {
  if (regime.kind === "franchise") return { htCents: ttcCents, vatCents: 0 };
  if (regime.kind === "normal") {
    const vat = Math.round((ttcCents * regime.rate) / (1 + regime.rate));
    return { htCents: ttcCents - vat, vatCents: vat };
  }
  if (costCents === null) return { htCents: null, vatCents: null };
  const margin = ttcCents - costCents;
  const vat = margin > 0 ? Math.round((margin * regime.rate) / (1 + regime.rate)) : 0;
  return { htCents: ttcCents - vat, vatCents: vat };
}
