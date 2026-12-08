import "server-only";
import type { Alert } from "@/lib/admin/alerts";
import { sortAlerts } from "@/lib/admin/alerts";
import { DB_OFF_NOTICE, loadCostLookup } from "@/lib/admin/internal-costs";
import { shopifyAdminBase } from "@/lib/admin/stock";
import { adminConfigured, fetchCatalogue, ShopifyDataError, type CatalogueRead } from "@/lib/dashboard/shopify-data";
import { db } from "@/lib/db/client";
import { listTasks, syncAutoTasks, type TaskRow } from "@/lib/db/tasks";
import {
  detectIssues,
  RULE_IDS,
  RULES,
  ruleOfKey,
  type Issue,
  type Priority,
  type Rule,
  type RuleId,
} from "@/lib/ops/tasks";

/* ══════════════════════════════════════════════════════════════
   TASKS.EXE — données du module 06 · Task Manager

   1. Les règles passent sur le catalogue partagé (aucune lecture
      Shopify de plus) et sur les coûts saisis.
   2. Les tâches automatiques enregistrées sont alignées sur ce qui a été
      trouvé : créées, fermées d'elles-mêmes quand la donnée est
      corrigée, rouvertes si le problème revient. Jamais en double.
   3. S'y ajoutent les tâches manuelles et les alertes techniques (ce
      qui empêche les règles de vérifier).
   Sans base interne, les vérifications s'affichent quand même, sans
   historique ni tâches manuelles.
   ══════════════════════════════════════════════════════════════ */

const DAY_MS = 86_400_000;
const RESOLVED_DAYS = 7;
const FRESH_MS = 2 * DAY_MS;
const MAX_RESOLVED = 30;

export interface IssueView extends Issue {
  /** Tâche enregistrée correspondante (null sans base interne). */
  taskId: string | null;
  /** Première détection. */
  since: number | null;
  /** Pièce créée dans Shopify depuis moins de 48 h. */
  fresh: boolean;
  /** Jours pleins depuis la première détection. */
  waitingDays: number | null;
  reopened: number;
}

export interface TaskGroup extends Rule {
  rule: RuleId;
  items: IssueView[];
  /** Fiches distinctes concernées. */
  products: number;
}

export interface ManualTask {
  id: string;
  title: string;
  detail: string | null;
  priority: Priority;
  dueOn: string | null;
  createdBy: string;
  createdAt: number;
}

export interface ResolvedTask {
  id: string;
  kind: "auto" | "manual";
  title: string;
  label: string;
  status: "done" | "dismissed";
  resolvedBy: string | null;
  resolvedAt: number;
}

export interface TasksPayload {
  generatedAt: number;
  currency: string;
  db: "ok" | "off" | "error";
  alerts: Alert[];
  groups: TaskGroup[];
  dismissed: IssueView[];
  manual: ManualTask[];
  resolved: ResolvedTask[];
  stats: {
    open: number;
    urgent: number;
    /** Fiches concernées par au moins une tâche automatique. */
    products: number;
    /** Tâches portant sur des pièces créées depuis 48 h. */
    fresh: number;
    /** Fermées d'elles-mêmes ces 7 derniers jours. */
    autoResolved: number;
  };
  /** La saisie des coûts est possible (base interne joignable). */
  costEntry: boolean;
  adminBase: string | null;
}

const SANTE = "/admin/sante";

function groupIssues(items: IssueView[]): TaskGroup[] {
  const by = new Map<RuleId, IssueView[]>();
  for (const i of items) {
    const g = by.get(i.rule);
    if (g) g.push(i);
    else by.set(i.rule, [i]);
  }
  return RULE_IDS.filter((r) => by.has(r))
    .map((rule) => {
      const list = by.get(rule) as IssueView[];
      return { rule, ...RULES[rule], items: list, products: new Set(list.map((i) => i.productId)).size };
    })
    .sort((a, b) => Math.min(...a.items.map((i) => i.priority)) - Math.min(...b.items.map((i) => i.priority)));
}

export async function buildTasks(fresh = false): Promise<TasksPayload> {
  const now = Date.now();
  const alerts: Alert[] = [];
  const costsP = loadCostLookup();

  let catalogue: CatalogueRead | null = null;
  if (!adminConfigured()) {
    alerts.push({
      key: "shopify-off",
      level: "warning",
      title: "Shopify Admin non configuré",
      detail: "Les vérifications automatiques des fiches sont suspendues : renseigner les identifiants dans Vercel.",
      href: SANTE,
    });
  } else {
    try {
      catalogue = await fetchCatalogue(fresh);
    } catch (err) {
      if (!(err instanceof ShopifyDataError)) console.error("[admin/tasks]", err);
      alerts.push({
        key: "catalogue",
        level: "critical",
        title: "Catalogue Shopify illisible",
        detail: `Vérifications automatiques suspendues, tâches existantes conservées. ${
          err instanceof ShopifyDataError ? err.message : "Réessayer dans un instant."
        }`,
        href: SANTE,
      });
    }
  }
  const costs = await costsP;

  /* Ce que les règles ont pu vérifier cette fois-ci. */
  const evaluated = new Set<string>(RULE_IDS);
  if (costs.status !== "ok") {
    evaluated.delete("missing_cost");
    evaluated.delete("price_below_cost");
  }
  if (costs.status === "off") {
    alerts.push({
      key: "db-off",
      level: "warning",
      title: "Base interne non configurée",
      detail: DB_OFF_NOTICE,
      href: SANTE,
    });
  } else if (costs.status === "error") {
    alerts.push({
      key: "db-error",
      level: "critical",
      title: "Base interne injoignable",
      detail: "Coûts d'achat et tâches indisponibles pour l'instant : les vérifications de coût sont suspendues.",
      href: SANTE,
    });
  }
  if (catalogue) {
    if (catalogue.sizeNotice) {
      evaluated.delete("missing_size");
      alerts.push({
        key: "sizes",
        level: "warning",
        title: "Tailles illisibles",
        detail: catalogue.sizeNotice,
        href: SANTE,
      });
    }
    if (!catalogue.costs) {
      evaluated.delete("untracked");
      alerts.push({
        key: "inventory",
        level: "warning",
        title: "Stock par variante illisible",
        detail:
          "Portée read_inventory manquante sur l'appli Shopify : le suivi des quantités n'est pas vérifié et les pièces vendues ne se distinguent pas.",
        href: SANTE,
      });
    }
    if (catalogue.truncated) {
      evaluated.clear();
      alerts.push({
        key: "truncated",
        level: "warning",
        title: "Catalogue tronqué",
        detail: "Plus de 5 000 fiches : seule une partie est vérifiée, et aucune tâche n'est fermée automatiquement.",
        href: SANTE,
      });
    }
  }

  const issues = catalogue
    ? detectIssues(catalogue.products, {
        now,
        costOf: costs.costOf,
        costsKnown: costs.status === "ok",
        sizesKnown: !catalogue.sizeNotice,
      })
    : [];

  /* Tâches enregistrées. */
  let rows: TaskRow[] | null = null;
  if (costs.status === "ok") {
    try {
      const sql = await db();
      if (catalogue) await syncAutoTasks(sql, issues, evaluated);
      rows = await listTasks(sql, now - RESOLVED_DAYS * DAY_MS);
    } catch (err) {
      console.error("[admin/tasks/db]", err);
      alerts.push({
        key: "tasks-db",
        level: "critical",
        title: "Tâches illisibles",
        detail: "La base interne n'a pas répondu : vérifications affichées sans historique.",
        href: SANTE,
      });
    }
  }

  const byKey = new Map((rows ?? []).filter((r) => r.kind === "auto").map((r) => [r.key, r]));
  const open: IssueView[] = [];
  const dismissed: IssueView[] = [];
  for (const i of issues) {
    const r = byKey.get(i.key);
    const view: IssueView = {
      ...i,
      taskId: r?.id ?? null,
      since: r?.createdAt ?? null,
      fresh: now - i.createdAt < FRESH_MS,
      waitingDays: r ? Math.floor((now - r.createdAt) / DAY_MS) : null,
      reopened: r?.reopened ?? 0,
    };
    if (r?.status === "dismissed") dismissed.push(view);
    else open.push(view);
  }

  const manual: ManualTask[] = (rows ?? [])
    .filter((r) => r.kind === "manual" && r.status === "open")
    .map((r) => ({
      id: r.id,
      title: r.title,
      detail: r.detail,
      priority: r.priority,
      dueOn: r.dueOn,
      createdBy: r.createdBy,
      createdAt: r.createdAt,
    }))
    .sort(
      (a, b) =>
        a.priority - b.priority || (a.dueOn ?? "9999").localeCompare(b.dueOn ?? "9999") || b.createdAt - a.createdAt,
    );

  const resolved: ResolvedTask[] = (rows ?? [])
    .filter((r) => r.status !== "open" && r.resolvedAt !== null && !(r.kind === "auto" && r.status === "dismissed"))
    .sort((a, b) => (b.resolvedAt ?? 0) - (a.resolvedAt ?? 0))
    .slice(0, MAX_RESOLVED)
    .map((r) => {
      const rule = r.rule ?? ruleOfKey(r.key);
      return {
        id: r.id,
        kind: r.kind,
        title: r.title,
        label: r.kind === "auto" && rule in RULES ? RULES[rule as RuleId].label : "Tâche manuelle",
        status: r.status as "done" | "dismissed",
        resolvedBy: r.resolvedBy,
        resolvedAt: r.resolvedAt as number,
      };
    });

  return {
    generatedAt: now,
    currency: "EUR",
    db: costs.status,
    alerts: sortAlerts(alerts),
    groups: groupIssues(open),
    dismissed,
    manual,
    resolved,
    stats: {
      open: open.length + manual.length,
      urgent: open.filter((i) => i.priority === 1).length + manual.filter((t) => t.priority === 1).length,
      products: new Set(open.map((i) => i.productId)).size,
      fresh: open.filter((i) => i.fresh).length,
      autoResolved: (rows ?? []).filter((r) => r.kind === "auto" && r.status === "done" && r.resolvedBy === "auto")
        .length,
    },
    costEntry: costs.status === "ok",
    adminBase: shopifyAdminBase(),
  };
}
