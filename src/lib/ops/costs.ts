/* ══════════════════════════════════════════════════════════════
   COSTS.DLL — règles des coûts d'achat, pures et testées

   Un coût se saisit en euros (« 12 », « 12,5 », « 12.50 »), se stocke
   en centimes entiers et ne s'invente jamais : une saisie vide reste
   « inconnu », elle ne devient pas 0. Zéro n'existe que tapé tel quel
   (pièce reçue gratuitement).
   ══════════════════════════════════════════════════════════════ */

export const COST_REASONS = ["saisie", "correction"] as const;
export type CostReason = (typeof COST_REASONS)[number];

/** Plafond d'un coût unitaire : au-delà, c'est une faute de frappe. */
export const MAX_COST_CENTS = 1_000_000;
/** Saisies par envoi groupé. */
export const MAX_ENTRIES = 500;
const MAX_NOTE = 200;

export interface CostInput {
  variantId: string;
  productId: string;
  cents: number;
  reason: CostReason;
  note: string | null;
}

/** Montant en euros tapé par une personne → centimes, ou null si illisible. */
export function parseCostInput(raw: unknown): number | null {
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw < 0) return null;
    const cents = Math.round(raw * 100);
    return Math.abs(cents - raw * 100) < 1e-6 && cents <= MAX_COST_CENTS ? cents : null;
  }
  if (typeof raw !== "string") return null;
  const v = raw.trim().replace(/\s|€/g, "");
  const m = v.match(/^(\d{1,6})(?:[.,](\d{1,2}))?$/);
  if (!m) return null;
  const cents = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return cents <= MAX_COST_CENTS ? cents : null;
}

const ID = /^\d{1,20}$/;

function cleanNote(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  /* Texte libre affiché dans la console : sans caractères de contrôle. */
  const v = raw
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .trim()
    .slice(0, MAX_NOTE);
  return v || null;
}

export interface ValidatedCosts {
  entries: CostInput[];
  /** Lignes refusées, avec la raison (pour le message à l'utilisatrice). */
  rejected: { index: number; reason: string }[];
}

/**
 * Ce qui arrive d'une Server Action est arbitraire : chaque champ est
 * revérifié, rien n'est pris tel quel. Une variante saisie deux fois dans
 * le même envoi ne garde que la dernière valeur.
 */
export function validateCostEntries(input: unknown): ValidatedCosts {
  const rejected: ValidatedCosts["rejected"] = [];
  if (!Array.isArray(input)) return { entries: [], rejected: [{ index: -1, reason: "Envoi illisible." }] };
  if (input.length > MAX_ENTRIES) {
    return { entries: [], rejected: [{ index: -1, reason: `Au plus ${MAX_ENTRIES} coûts par envoi.` }] };
  }
  const byVariant = new Map<string, CostInput>();
  input.forEach((raw, index) => {
    const r = (raw ?? {}) as Record<string, unknown>;
    const variantId = typeof r.variantId === "string" ? r.variantId : "";
    const productId = typeof r.productId === "string" ? r.productId : "";
    if (!ID.test(variantId) || !ID.test(productId)) {
      rejected.push({ index, reason: "Pièce inconnue." });
      return;
    }
    const cents = parseCostInput(r.cost);
    if (cents === null) {
      rejected.push({ index, reason: "Montant illisible (exemple : 12,50)." });
      return;
    }
    const reason = (COST_REASONS as readonly unknown[]).includes(r.reason) ? (r.reason as CostReason) : "saisie";
    byVariant.set(variantId, { variantId, productId, cents, reason, note: cleanNote(r.note) });
  });
  return { entries: [...byVariant.values()], rejected };
}

/** Centimes → euros, pour l'affichage et les calculs en euros. */
export const toEuros = (cents: number) => cents / 100;
