"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { LCD, MONO } from "@/components/y2k/kit";
import { ConsoleShell } from "@/components/admin/console-shell";
import { CostField, SaveBar, useCostDrafts, type CostDrafts } from "@/components/admin/cost-entry";
import { AlertList, CockpitTile } from "@/components/admin/overview-view";
import { SyncStatus } from "@/components/admin/period-bar";
import {
  BAD,
  GOOD,
  Panel,
  PlasticButton,
  SectionMessage,
  Skeleton,
  Thumb,
  fmtAgo,
  fmtDateTime,
  fmtInt,
} from "@/components/admin/ui";
import { usePeriodResource } from "@/components/admin/use-period-resource";
import { addTask, changeTaskStatus } from "@/lib/actions/task-actions";
import type { IssueView, ManualTask, ResolvedTask, TaskGroup, TasksPayload } from "@/lib/admin/tasks";
import { RULES, type Priority } from "@/lib/ops/tasks";

/* ══════════════════════════════════════════════════════════════
   06 · TASK MANAGER

   Ce qu'il reste à faire, regroupé par type de tâche : « Coût d'achat à
   saisir — à faire sur 12 articles ». Les coûts se saisissent ici même ;
   le reste se corrige dans Shopify, à un clic. Une tâche se ferme
   d'elle-même quand la donnée est corrigée. S'y ajoutent les tâches
   manuelles et les alertes techniques.
   ══════════════════════════════════════════════════════════════ */

const PRIORITY: Record<Priority, { label: string; icon: string; color: string; bg: string }> = {
  1: { label: "Urgent", icon: "🔴", color: "#b0103f", bg: "#fff0f4" },
  2: { label: "À faire", icon: "🟠", color: "#7a4a00", bg: "#fff8dc" },
  3: { label: "Quand possible", icon: "⚪", color: "#5b5872", bg: "#f1f0f5" },
};
const PREVIEW = 8;
const FIELD = `${MONO} rounded-md border-2 border-[#c6c2d8] bg-white px-2 py-1.5 text-[1rem] text-[#1e1640] focus-visible:outline-2 focus-visible:outline-[#7147d4]`;

function PriorityBadge({ p }: { p: Priority }) {
  const m = PRIORITY[p];
  return (
    <span
      className={`${MONO} inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.75rem] font-bold whitespace-nowrap`}
      style={{ background: m.bg, color: m.color }}
    >
      <span aria-hidden>{m.icon}</span>
      {m.label}
    </span>
  );
}

function plural(n: number, one: string, many = `${one}s`) {
  return `${fmtInt(n)} ${n > 1 ? many : one}`;
}

/* ── Tâches automatiques ─────────────────────────────────────────────── */

type Act = (id: string, status: "open" | "done" | "dismissed") => void;

function IssueRow({
  i,
  group,
  drafts,
  adminBase,
  currency,
  act,
  busy,
}: {
  i: IssueView;
  group: TaskGroup;
  drafts: CostDrafts | null;
  adminBase: string | null;
  currency: string;
  act: Act;
  busy: boolean;
}) {
  const inConsole = drafts && i.variantId && (group.where === "console" || group.where === "both");
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2">
      <Thumb src={i.image} alt="" />
      <div className="min-w-0 flex-1 basis-48">
        <p className={`${MONO} text-[0.9375rem] leading-snug font-bold text-[#1e1640]`}>
          {i.title}
          {i.variant && <span className="font-normal text-[#6b6785]"> · {i.variant}</span>}
          {i.fresh && (
            <span className="ml-1.5 rounded-full bg-[#ffe3f3] px-1.5 py-0.5 text-[0.6875rem] font-bold text-[#b0105f] uppercase">
              nouvelle pièce
            </span>
          )}
          {i.reopened > 0 && (
            <span className="ml-1.5 rounded-full bg-[#fff0f4] px-1.5 py-0.5 text-[0.6875rem] font-bold text-[#b0103f] uppercase">
              revenue
            </span>
          )}
        </p>
        <p className={`${MONO} text-[0.8125rem] text-[#6b6785]`}>
          {[
            i.status === "DRAFT" ? "brouillon" : null,
            i.detail,
            i.waitingDays ? `en attente depuis ${i.waitingDays} j` : null,
          ]
            .filter(Boolean)
            .join(" · ") || " "}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        {inConsole && (
          <CostField
            target={{ variantId: i.variantId as string, productId: i.productId, current: i.cost }}
            drafts={drafts}
            label={`Coût d'achat : ${i.title}${i.variant ? ` (${i.variant})` : ""}`}
            currency={currency}
          />
        )}
        <span className={`${MONO} flex flex-wrap gap-x-3 text-[0.8125rem] font-bold text-[#5b2fb8]`}>
          {group.where !== "console" && adminBase && (
            <a
              href={`${adminBase}/products/${i.productId}`}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:underline"
            >
              corriger dans Shopify ↗
            </a>
          )}
          <Link href={`/admin/stock/${i.productId}`} className="hover:underline">
            fiche
          </Link>
        </span>
        {i.taskId && (
          <button
            type="button"
            disabled={busy}
            onClick={() => act(i.taskId as string, "dismissed")}
            className={`${MONO} cursor-pointer text-[0.8125rem] text-[#6b6785] underline-offset-2 hover:underline disabled:opacity-50`}
            title="Ne plus signaler cette vérification pour cette pièce"
          >
            ignorer
          </button>
        )}
      </div>
    </li>
  );
}

function GroupCard({
  g,
  drafts,
  adminBase,
  currency,
  act,
  busy,
}: {
  g: TaskGroup;
  drafts: CostDrafts | null;
  adminBase: string | null;
  currency: string;
  act: Act;
  busy: boolean;
}) {
  const [all, setAll] = useState(false);
  const top = Math.min(...g.items.map((i) => i.priority)) as Priority;
  const shown = all ? g.items : g.items.slice(0, PREVIEW);
  const editable = drafts && (g.where === "console" || g.where === "both");
  return (
    <section
      className="rounded-xl border-2 border-[#d6d2e6] bg-white p-3 shadow-[3px_3px_0_rgba(24,12,58,0.18)]"
      aria-label={g.label}
    >
      <header className="flex flex-wrap items-start gap-x-3 gap-y-1.5">
        <PriorityBadge p={top} />
        <div className="min-w-0 flex-1">
          <h2 className={`${MONO} text-[1rem] leading-snug font-bold text-[#1e1640]`}>
            {g.label}{" "}
            <span className="font-normal text-[#4a4566]">
              — à faire sur <b className={`${LCD} text-[1.25rem] text-[#d3016d]`}>{fmtInt(g.items.length)}</b>{" "}
              {g.items.length > 1 ? "articles" : "article"}
              {g.products !== g.items.length && <> ({plural(g.products, "fiche")})</>}
            </span>
          </h2>
          <p className={`${MONO} text-[0.8125rem] text-[#4a4566]`}>
            {g.why} <b className="text-[#3b1d8f]">→ {g.action}.</b>
          </p>
        </div>
      </header>
      <ul className="mt-2 divide-y divide-[#ece9f5]">
        {shown.map((i) => (
          <IssueRow
            key={i.key}
            i={i}
            group={g}
            drafts={editable ? drafts : null}
            adminBase={adminBase}
            currency={currency}
            act={act}
            busy={busy}
          />
        ))}
      </ul>
      {g.items.length > PREVIEW && (
        <div className="pt-2">
          <PlasticButton onClick={() => setAll((v) => !v)}>
            {all ? "Réduire" : `Afficher les ${fmtInt(g.items.length - PREVIEW)} autres`}
          </PlasticButton>
        </div>
      )}
    </section>
  );
}

/* ── Tâches manuelles ────────────────────────────────────────────────── */

function NewTask({ onDone }: { onDone: (message: string | null, error?: string) => void }) {
  const [title, setTitle] = useState("");
  const [detail, setDetail] = useState("");
  const [priority, setPriority] = useState<Priority>(2);
  const [dueOn, setDueOn] = useState("");
  const [pending, start] = useTransition();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || pending) return;
    start(async () => {
      const res = await addTask({ title, detail, priority, dueOn });
      if (!res.ok) return onDone(null, res.error);
      setTitle("");
      setDetail("");
      setDueOn("");
      setPriority(2);
      onDone("Tâche ajoutée.");
    });
  };
  return (
    <form onSubmit={submit} className="space-y-2">
      <label className={`${MONO} block space-y-1 text-[0.8125rem] font-bold text-[#3b1d8f]`}>
        <span>Nouvelle tâche</span>
        <input
          className={`${FIELD} w-full`}
          value={title}
          maxLength={140}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Shooting des pièces du lot Lyon"
          required
        />
      </label>
      <input
        className={`${FIELD} w-full !text-[0.875rem]`}
        value={detail}
        maxLength={500}
        onChange={(e) => setDetail(e.target.value)}
        placeholder="Précision (facultatif)"
        aria-label="Précision (facultatif)"
      />
      <div className="flex flex-wrap items-end gap-2">
        <label className={`${MONO} block space-y-1 text-[0.8125rem] font-bold text-[#3b1d8f]`}>
          <span>Priorité</span>
          <select
            className={`${FIELD} block`}
            value={priority}
            onChange={(e) => setPriority(Number(e.target.value) as Priority)}
          >
            {([1, 2, 3] as const).map((p) => (
              <option key={p} value={p}>
                {PRIORITY[p].label}
              </option>
            ))}
          </select>
        </label>
        <label className={`${MONO} block space-y-1 text-[0.8125rem] font-bold text-[#3b1d8f]`}>
          <span>
            Échéance <span className="font-normal text-[#6b6785]">· facultatif</span>
          </span>
          <input type="date" className={`${FIELD} block`} value={dueOn} onChange={(e) => setDueOn(e.target.value)} />
        </label>
        <PlasticButton type="submit" active disabled={!title.trim() || pending} className="mb-0.5">
          {pending ? "Ajout…" : "＋ Ajouter"}
        </PlasticButton>
      </div>
    </form>
  );
}

function ManualList({ tasks, today, act, busy }: { tasks: ManualTask[]; today: string; act: Act; busy: boolean }) {
  if (tasks.length === 0) {
    return <p className={`${MONO} text-[0.9375rem] text-[#4a4566]`}>Aucune tâche manuelle en cours.</p>;
  }
  return (
    <ul className="divide-y divide-[#ece9f5]">
      {tasks.map((t) => {
        const late = t.dueOn !== null && t.dueOn < today;
        return (
          <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2">
            <PriorityBadge p={t.priority} />
            <div className="min-w-0 flex-1 basis-48">
              <p className={`${MONO} text-[0.9375rem] font-bold text-[#1e1640]`}>{t.title}</p>
              <p className={`${MONO} text-[0.8125rem] text-[#6b6785]`}>
                {t.detail && <>{t.detail} · </>}
                {t.dueOn && (
                  <span style={late ? { color: BAD, fontWeight: 700 } : undefined}>
                    {late ? "en retard · " : ""}pour le {new Date(`${t.dueOn}T12:00:00Z`).toLocaleDateString("fr-FR")}{" "}
                    ·{" "}
                  </span>
                )}
                ajoutée {fmtAgo(t.createdAt)}
              </p>
            </div>
            <PlasticButton onClick={() => act(t.id, "done")} disabled={busy}>
              ✓ Fait
            </PlasticButton>
            <button
              type="button"
              disabled={busy}
              onClick={() => act(t.id, "dismissed")}
              className={`${MONO} cursor-pointer text-[0.8125rem] text-[#6b6785] underline-offset-2 hover:underline disabled:opacity-50`}
            >
              abandonner
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/* ── Historique et tâches ignorées ───────────────────────────────────── */

function who(r: ResolvedTask): string {
  if (r.resolvedBy === "auto") return "réglée seule : donnée corrigée";
  const by = r.resolvedBy ? ` par ${r.resolvedBy.split("@")[0]}` : "";
  return r.status === "dismissed" ? `abandonnée${by}` : `faite${by}`;
}

function History({
  resolved,
  dismissed,
  act,
  busy,
}: {
  resolved: ResolvedTask[];
  dismissed: IssueView[];
  act: Act;
  busy: boolean;
}) {
  const [showIgnored, setShowIgnored] = useState(false);
  return (
    <div className="space-y-3">
      {resolved.length === 0 ? (
        <p className={`${MONO} text-[0.9375rem] text-[#4a4566]`}>Rien de réglé ces 7 derniers jours.</p>
      ) : (
        <ul className="divide-y divide-[#ece9f5]">
          {resolved.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
              <span aria-hidden style={{ color: r.status === "done" ? GOOD : "#6b6785" }}>
                {r.status === "done" ? "✓" : "–"}
              </span>
              <div className="min-w-0 flex-1 basis-48">
                <p className={`${MONO} text-[0.875rem] text-[#1e1640]`}>
                  <b>{r.title}</b> <span className="text-[#6b6785]">· {r.label}</span>
                </p>
                <p className={`${MONO} text-[0.75rem] text-[#6b6785]`}>
                  {who(r)} · {fmtDateTime(r.resolvedAt)}
                </p>
              </div>
              {r.kind === "manual" && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => act(r.id, "open")}
                  className={`${MONO} cursor-pointer text-[0.8125rem] font-bold text-[#5b2fb8] hover:underline disabled:opacity-50`}
                >
                  reprendre
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {dismissed.length > 0 && (
        <div>
          <PlasticButton onClick={() => setShowIgnored((v) => !v)} aria-expanded={showIgnored}>
            {showIgnored ? "Masquer" : "Voir"} les vérifications ignorées ({fmtInt(dismissed.length)})
          </PlasticButton>
          {showIgnored && (
            <ul className="mt-2 divide-y divide-[#ece9f5]">
              {dismissed.map((i) => (
                <li key={i.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
                  <p className={`${MONO} min-w-0 flex-1 basis-48 text-[0.875rem] text-[#1e1640]`}>
                    <b>{i.title}</b>
                    {i.variant && <> · {i.variant}</>} <span className="text-[#6b6785]">· {RULES[i.rule].label}</span>
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => act(i.taskId as string, "open")}
                    className={`${MONO} cursor-pointer text-[0.8125rem] font-bold text-[#5b2fb8] hover:underline disabled:opacity-50`}
                  >
                    reprendre
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════════════ */

export function TasksView({ email, today }: { email: string; today: string }) {
  const res = usePeriodResource<TasksPayload>("/api/admin/tasks");
  const p = res.shown;
  const loading = res.loading && !!p;
  const currency = p?.currency ?? "EUR";
  const drafts = useCostDrafts(res.reload);
  const [busy, start] = useTransition();
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const act: Act = (id, status) =>
    start(async () => {
      const r = await changeTaskStatus(id, status);
      setMessage(r.ok ? null : { tone: "error", text: r.error });
      res.reload();
    });

  const s = p?.stats;
  const hasDrafts = Object.keys(drafts.drafts).length > 0 || drafts.message !== null;

  return (
    <ConsoleShell
      active="tasks"
      email={email}
      status={<SyncStatus loading={res.loading} generatedAt={res.payload?.generatedAt} />}
      actions={
        <PlasticButton
          onClick={res.refresh}
          disabled={res.refreshing}
          title="Relire le catalogue Shopify et revérifier"
        >
          ↻ Vérifier
        </PlasticButton>
      }
    >
      {res.fatal && (
        <div className="space-y-2">
          <SectionMessage tone="error">{res.fatal}</SectionMessage>
          <PlasticButton onClick={res.refresh}>Réessayer</PlasticButton>
        </div>
      )}

      <section aria-label="Tâches en chiffres" className="grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-4">
        {s ? (
          <>
            <CockpitTile
              label="À faire"
              value={fmtInt(s.open)}
              sub={s.fresh > 0 ? <>dont {fmtInt(s.fresh)} sur des pièces créées depuis 48 h</> : <>tâches ouvertes</>}
            />
            <CockpitTile
              label="Urgentes"
              value={fmtInt(s.urgent)}
              tone={s.urgent > 0 ? "alert" : undefined}
              sub={
                s.urgent > 0 ? (
                  <>vente à perte, double vente, prix absent…</>
                ) : (
                  <span style={{ color: GOOD }}>✓ rien d&apos;urgent</span>
                )
              }
            />
            <CockpitTile
              label="Articles concernés"
              value={fmtInt(s.products)}
              sub={<>fiches avec au moins une vérification</>}
            />
            <CockpitTile
              label="Réglées seules"
              value={fmtInt(s.autoResolved)}
              sub={<>fermées d&apos;elles-mêmes ces 7 jours, la donnée une fois corrigée</>}
            />
          </>
        ) : (
          Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-28" />)
        )}
      </section>

      {p && p.alerts.length > 0 && (
        <Panel
          title="SYSTEM.ALERT — Alertes techniques"
          icon="⚠️"
          state={{ status: "ok", data: p.alerts }}
          loading={loading}
        >
          {(alerts) => <AlertList alerts={alerts} />}
        </Panel>
      )}

      {message && (
        <p className={`${MONO} text-[0.875rem]`} style={{ color: message.tone === "ok" ? GOOD : BAD }} role="status">
          {message.tone === "ok" ? "✓ " : "⚠ "}
          {message.text}
        </p>
      )}

      <Panel
        title="TODO.EXE — Vérifications des fiches"
        icon="✅"
        state={p ? { status: "ok", data: p } : undefined}
        loading={loading}
      >
        {(x) =>
          x.groups.length === 0 ? (
            <p className={`${MONO} text-[0.9375rem]`} style={{ color: GOOD }}>
              ✓ Toutes les fiches vérifiées sont complètes.
            </p>
          ) : (
            <div className="space-y-3">
              {x.groups.map((g) => (
                <GroupCard
                  key={g.rule}
                  g={g}
                  drafts={x.costEntry ? drafts : null}
                  adminBase={x.adminBase}
                  currency={currency}
                  act={act}
                  busy={busy}
                />
              ))}
              {hasDrafts && <SaveBar drafts={drafts} />}
            </div>
          )
        }
      </Panel>

      <div className="grid gap-6 xl:grid-cols-2">
        <Panel
          title="MANUAL.TXT — Mes tâches"
          icon="📝"
          state={
            !p
              ? undefined
              : p.db !== "ok"
                ? {
                    status: p.db === "off" ? "unconfigured" : "error",
                    message: "Tâches manuelles indisponibles sans base interne.",
                  }
                : { status: "ok", data: p.manual }
          }
          loading={loading}
        >
          {(manual) => (
            <div className="space-y-3">
              <NewTask
                onDone={(ok, error) => {
                  setMessage(error ? { tone: "error", text: error } : ok ? { tone: "ok", text: ok } : null);
                  res.reload();
                }}
              />
              <ManualList tasks={manual} today={today} act={act} busy={busy} />
            </div>
          )}
        </Panel>
        <Panel
          title="DONE.LOG — Réglé ces 7 derniers jours"
          icon="🗂️"
          state={p ? { status: "ok", data: p } : undefined}
          loading={loading}
        >
          {(x) => <History resolved={x.resolved} dismissed={x.dismissed} act={act} busy={busy} />}
        </Panel>
      </div>
    </ConsoleShell>
  );
}
