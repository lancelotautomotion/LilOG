import { gidNumber, type CatalogueProduct } from "./catalogue";
import { NO_CATEGORY } from "./inventory";
import { categoryForProduct } from "@/lib/categories";

/* ══════════════════════════════════════════════════════════════
   TASKS.SYS — vérifications automatiques des fiches, pures et testées

   Chaque règle regarde le catalogue (et les coûts saisis) et signale ce
   qui manque, pièce par pièce. Un signalement a une clé stable
   (« missing_cost:123 ») : c'est elle qui empêche les doublons et qui
   permet de fermer la tâche d'elle-même quand le problème disparaît.

   Les règles ne signalent que ce qui est sûr : une donnée illisible
   (portée Shopify manquante, base injoignable) ne fait pas une tâche,
   elle fait une alerte technique.
   ══════════════════════════════════════════════════════════════ */

export const RULE_IDS = [
  "price_below_cost",
  "missing_price",
  "untracked",
  "missing_cost",
  "missing_category",
  "missing_size",
  "missing_image",
  "stale_draft",
] as const;
export type RuleId = (typeof RULE_IDS)[number];

export type Priority = 1 | 2 | 3;

export interface Rule {
  label: string;
  /** Ce qu'il faut faire, à l'infinitif. */
  action: string;
  /** Pourquoi ça compte, en une phrase. */
  why: string;
  /** Où se corrige la donnée : dans la console (données internes) ou dans Shopify. */
  where: "console" | "shopify" | "both";
  priority: Priority;
}

export const RULES: Record<RuleId, Rule> = {
  price_below_cost: {
    label: "Prix de vente au niveau du coût d'achat, ou en dessous",
    action: "Vérifier le prix dans Shopify, ou corriger le coût ici",
    why: "Chaque vente de ces pièces fait perdre de l'argent.",
    where: "both",
    priority: 1,
  },
  missing_price: {
    label: "Prix de vente absent",
    action: "Renseigner le prix dans Shopify",
    why: "Une pièce en ligne sans prix ne peut pas être vendue correctement.",
    where: "shopify",
    priority: 1,
  },
  untracked: {
    label: "Quantité non suivie par Shopify",
    action: "Activer le suivi du stock (quantité 1) dans Shopify",
    why: "Sans suivi, une pièce unique peut être vendue deux fois.",
    where: "shopify",
    priority: 1,
  },
  missing_cost: {
    label: "Coût d'achat à saisir",
    action: "Saisir le coût d'achat ici",
    why: "Sans coût, ni la marge ni la valeur du stock ne sont connues.",
    where: "console",
    priority: 2,
  },
  missing_category: {
    label: "Rayon manquant",
    action: "Ranger la pièce dans une collection du site (ou corriger son type) dans Shopify",
    why: "La pièce n'apparaît dans aucun rayon de la boutique.",
    where: "shopify",
    priority: 2,
  },
  missing_size: {
    label: "Taille manquante",
    action: "Renseigner la taille dans Shopify (« taille unique » pour un accessoire)",
    why: "Les clientes filtrent par taille : sans elle, la pièce est invisible.",
    where: "shopify",
    priority: 2,
  },
  missing_image: {
    label: "Photo manquante",
    action: "Ajouter au moins une photo dans Shopify",
    why: "Une pièce sans photo ne se vend pas.",
    where: "shopify",
    priority: 2,
  },
  stale_draft: {
    label: "Brouillon en attente depuis plus de 14 jours",
    action: "Terminer la fiche et la publier, ou l'archiver",
    why: "Une pièce en brouillon est du stock immobilisé qui ne se vend pas.",
    where: "shopify",
    priority: 3,
  },
};

export const STALE_DRAFT_DAYS = 14;
const DAY_MS = 86_400_000;
const SELLING = new Set(["ACTIVE", "UNLISTED"]);

export interface Issue {
  /** Clé stable : règle + pièce. */
  key: string;
  rule: RuleId;
  productId: string;
  /** Variante concernée, pour une règle qui porte sur une variante. */
  variantId: string | null;
  handle: string;
  title: string;
  variant: string | null;
  image: string | null;
  status: string;
  /** Création de la fiche dans Shopify. */
  createdAt: number;
  priority: Priority;
  /** Précision chiffrée (« prix 20 € ≤ coût 25 € »). */
  detail: string | null;
  /** Coût courant (euros) pour une règle corrigeable dans la console. */
  cost: number | null;
  price: number | null;
}

export interface DetectOptions {
  now: number;
  /** Coût d'achat saisi (euros), ou null. */
  costOf: (variantId: string) => number | null;
  /** Le registre des coûts a été lu : sinon, aucune règle de coût. */
  costsKnown: boolean;
  /** Les tailles ont pu être lues : sinon, pas de tâche « taille ». */
  sizesKnown: boolean;
}

const euros = (v: number) => `${v.toFixed(2).replace(".", ",")} €`;

/** Tous les signalements du catalogue, triés par priorité puis par pièce. */
export function detectIssues(products: readonly CatalogueProduct[], o: DetectOptions): Issue[] {
  const out: Issue[] = [];
  for (const p of products) {
    if (p.giftCard) continue;
    const draft = p.status === "DRAFT";
    const selling = SELLING.has(p.status);
    if (!draft && !selling) continue;

    const productId = gidNumber(p.id);
    const single = p.variants.length === 1 && !p.moreVariants;
    /* Une pièce épuisée ne demande plus qu'une chose : son coût, pour la marge. */
    const available = p.variants.filter((v) => !(v.tracked === true && (v.quantity ?? 0) <= 0));
    const onShelf = draft || available.length > 0;

    const push = (rule: RuleId, v: CatalogueProduct["variants"][number] | null, extra: Partial<Issue> = {}) =>
      out.push({
        key: v ? `${rule}:${gidNumber(v.id)}` : `${rule}:p${productId}`,
        rule,
        productId,
        variantId: v ? gidNumber(v.id) : null,
        handle: p.handle,
        title: p.title,
        variant: v && !single && !/^default title$/i.test(v.title) ? v.title : null,
        image: p.image,
        status: p.status,
        createdAt: p.createdAt,
        priority: RULES[rule].priority,
        detail: null,
        cost: null,
        price: v ? v.price : p.price,
        ...extra,
      });

    /* ── Variante par variante ── */
    for (const v of p.variants) {
      const id = gidNumber(v.id);
      const cost = o.costsKnown ? o.costOf(id) : null;
      const soldOut = v.tracked === true && (v.quantity ?? 0) <= 0;
      if (o.costsKnown && cost === null) {
        /* Une pièce vendue sans coût fausse la marge réalisée : moins
           urgent qu'une pièce en rayon, mais à faire. */
        push(
          "missing_cost",
          v,
          soldOut && !draft ? { priority: 3, detail: "pièce vendue : pour la marge réalisée" } : {},
        );
      }
      if (soldOut && !draft) continue;
      if (cost !== null && v.price !== null && v.price > 0 && v.price <= cost) {
        push("price_below_cost", v, { cost, detail: `prix ${euros(v.price)} ≤ coût ${euros(cost)}` });
      }
      if (selling && (v.price === null || v.price <= 0)) push("missing_price", v);
    }

    if (!onShelf) continue;

    /* ── Fiche par fiche ── */
    if (selling && p.variants.some((v) => v.tracked === false)) push("untracked", null);
    if ((categoryForProduct(p.collections, p.productType)?.catKey ?? NO_CATEGORY) === NO_CATEGORY) {
      push("missing_category", null, {
        detail: p.productType ? `type « ${p.productType} » sans rayon` : "ni collection du site, ni type",
      });
    }
    if (o.sizesKnown && !p.sizeUnreadable && p.variants.some((v) => v.size === null)) push("missing_size", null);
    if (selling && !p.image) push("missing_image", null);
    if (draft && o.now - p.createdAt > STALE_DRAFT_DAYS * DAY_MS) {
      push("stale_draft", null, { detail: `créé il y a ${Math.floor((o.now - p.createdAt) / DAY_MS)} jours` });
    }
  }
  return out.sort(
    (a, b) =>
      a.priority - b.priority ||
      RULE_IDS.indexOf(a.rule) - RULE_IDS.indexOf(b.rule) ||
      a.title.localeCompare(b.title, "fr") ||
      a.key.localeCompare(b.key),
  );
}

/* ── Rapprochement avec les tâches enregistrées ───────────────────────── */

export type TaskStatus = "open" | "done" | "dismissed";

export interface AutoTaskRecord {
  key: string;
  status: TaskStatus;
}

export interface ReconcilePlan {
  /** Nouveaux signalements : une tâche à créer. */
  create: Issue[];
  /** Problème revenu sur une tâche close d'elle-même : à rouvrir. */
  reopen: string[];
  /** Problème disparu : la tâche se ferme d'elle-même. */
  resolve: string[];
}

export const ruleOfKey = (key: string): string => key.slice(0, key.indexOf(":"));

/**
 * Ce qu'il faut écrire pour que les tâches automatiques reflètent les
 * signalements. Une tâche ignorée le reste, que le problème persiste ou
 * non : c'est une décision de Louna, pas de la règle.
 *
 * `evaluated` : règles réellement vérifiées cette fois-ci. Une règle qui
 * n'a pas pu l'être (coûts ou tailles illisibles, catalogue tronqué) ne
 * signale rien, et son silence ne doit surtout pas fermer ses tâches.
 */
export function reconcile(
  records: readonly AutoTaskRecord[],
  issues: readonly Issue[],
  evaluated: ReadonlySet<string> = new Set(RULE_IDS),
): ReconcilePlan {
  const byKey = new Map(records.map((r) => [r.key, r]));
  const live = new Set(issues.map((i) => i.key));
  const create: Issue[] = [];
  const reopen: string[] = [];
  for (const i of issues) {
    const r = byKey.get(i.key);
    if (!r) create.push(i);
    else if (r.status === "done") reopen.push(i.key);
  }
  const resolve = records
    .filter((r) => r.status === "open" && !live.has(r.key) && evaluated.has(ruleOfKey(r.key)))
    .map((r) => r.key);
  return { create, reopen, resolve };
}

export const isEmptyPlan = (p: ReconcilePlan) => p.create.length + p.reopen.length + p.resolve.length === 0;

/* ── Tâches manuelles ─────────────────────────────────────────────────── */

export interface ManualTaskInput {
  title: string;
  detail: string | null;
  priority: Priority;
  /** AAAA-MM-JJ */
  dueOn: string | null;
}

function clean(raw: unknown, max: number): string | null {
  if (typeof raw !== "string") return null;
  // Texte libre affiché dans la console : sans caractères de contrôle.
  const v = raw
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .trim()
    .slice(0, max);
  return v || null;
}

export function validateManualTask(raw: unknown): { task: ManualTaskInput } | { error: string } {
  const r = (raw ?? {}) as Record<string, unknown>;
  const title = clean(r.title, 140);
  if (!title) return { error: "Décrire la tâche en quelques mots." };
  const priority = r.priority === 1 || r.priority === 2 || r.priority === 3 ? r.priority : 2;
  let dueOn: string | null = null;
  if (typeof r.dueOn === "string" && r.dueOn !== "") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.dueOn) || Number.isNaN(Date.parse(r.dueOn)) || r.dueOn < "2015-01-01") {
      return { error: "Échéance invalide." };
    }
    dueOn = r.dueOn;
  }
  return { task: { title, detail: clean(r.detail, 500), priority, dueOn } };
}
