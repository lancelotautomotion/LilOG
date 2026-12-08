"use client";

import { useState, useTransition } from "react";
import { MONO } from "@/components/y2k/kit";
import { BAD, GOOD, PlasticButton, fmtMoney } from "@/components/admin/ui";
import { saveCosts } from "@/lib/actions/cost-actions";
import { parseCostInput } from "@/lib/ops/costs";

/* ══════════════════════════════════════════════════════════════
   Saisie des coûts d'achat : champ, brouillons et barre d'envoi

   Partagé par l'inventaire (saisie en série) et la page d'une pièce.
   Les montants tapés restent des brouillons jusqu'à « Enregistrer » :
   un seul envoi, tout ou rien, et un message clair sur ce qui a été
   retenu. Un champ vide n'enregistre rien (jamais un 0 implicite).
   ══════════════════════════════════════════════════════════════ */

export interface CostTarget {
  variantId: string;
  productId: string;
  /** Coût courant en euros, null s'il n'a jamais été saisi. */
  current: number | null;
}

interface Draft extends CostTarget {
  value: string;
}

type Message = { tone: "ok" | "error"; text: string };

export function useCostDrafts(onSaved: () => void) {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [note, setNote] = useState("");
  const [message, setMessage] = useState<Message | null>(null);
  const [pending, start] = useTransition();

  const set = (t: CostTarget, value: string) => {
    setMessage(null);
    setDrafts((d) => {
      const next = { ...d };
      if (value === "") delete next[t.variantId];
      else next[t.variantId] = { ...t, value };
      return next;
    });
  };

  const all = Object.values(drafts);
  const ready = all.filter((d) => {
    const cents = parseCostInput(d.value);
    return cents !== null && (d.current === null || cents !== Math.round(d.current * 100));
  });
  const invalid = all.filter((d) => parseCostInput(d.value) === null).length;

  const save = () => {
    if (ready.length === 0 || pending) return;
    start(async () => {
      const res = await saveCosts(
        ready.map((d) => ({
          variantId: d.variantId,
          productId: d.productId,
          cost: d.value,
          reason: d.current === null ? "saisie" : "correction",
          note: note || undefined,
        })),
      );
      if (!res.ok) {
        setMessage({ tone: "error", text: res.error });
        return;
      }
      const parts = [`${res.saved} coût${res.saved > 1 ? "s" : ""} enregistré${res.saved > 1 ? "s" : ""}`];
      if (res.unchanged) parts.push(`${res.unchanged} inchangé${res.unchanged > 1 ? "s" : ""}`);
      if (res.rejected) parts.push(`${res.rejected} refusé${res.rejected > 1 ? "s" : ""} (pièce introuvable)`);
      setMessage({ tone: "ok", text: parts.join(" · ") });
      setDrafts({});
      setNote("");
      onSaved();
    });
  };

  const reset = () => {
    setDrafts({});
    setNote("");
    setMessage(null);
  };

  return { drafts, set, ready: ready.length, invalid, save, pending, message, note, setNote, reset };
}

export type CostDrafts = ReturnType<typeof useCostDrafts>;

/** Champ de saisie d'un coût unitaire, en euros. */
export function CostField({
  target,
  drafts,
  label,
  currency,
}: {
  target: CostTarget;
  drafts: CostDrafts;
  label: string;
  currency: string;
}) {
  const value = drafts.drafts[target.variantId]?.value ?? "";
  const bad = value !== "" && parseCostInput(value) === null;
  return (
    <span className="inline-flex items-center gap-1">
      <input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={value}
        onChange={(e) => drafts.set(target, e.target.value.slice(0, 12))}
        onKeyDown={(e) => {
          if (e.key === "Enter") drafts.save();
        }}
        placeholder={target.current !== null ? fmtMoney(target.current, currency, true) : "€"}
        aria-label={label}
        aria-invalid={bad || undefined}
        className={`${MONO} w-[5.5rem] rounded-md border-2 bg-white px-1.5 py-1 text-right text-[0.875rem] text-[#1e1640] tabular-nums focus-visible:outline-2 focus-visible:outline-[#7147d4] ${
          bad ? "border-[#d3164a]" : value ? "border-[#7147d4]" : "border-[#c6c2d8]"
        }`}
      />
    </span>
  );
}

/** Barre d'envoi, collée en bas de l'écran pendant la saisie. */
export function SaveBar({ drafts, onClose }: { drafts: CostDrafts; onClose?: () => void }) {
  return (
    <div className="sticky bottom-3 z-30 mt-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border-2 border-[#2a1370] bg-white/95 p-2.5 shadow-[4px_4px_0_rgba(24,12,58,0.35)] backdrop-blur">
        <p className={`${MONO} min-w-0 flex-1 text-[0.875rem] text-[#1e1640]`} role="status" aria-live="polite">
          {drafts.message ? (
            <span style={{ color: drafts.message.tone === "ok" ? GOOD : BAD }}>
              {drafts.message.tone === "ok" ? "✓ " : "⚠ "}
              {drafts.message.text}
            </span>
          ) : drafts.ready > 0 ? (
            <>
              <b>{drafts.ready}</b> coût{drafts.ready > 1 ? "s" : ""} prêt{drafts.ready > 1 ? "s" : ""} à enregistrer
              {drafts.invalid > 0 && <span style={{ color: BAD }}> · {drafts.invalid} illisible(s)</span>}
            </>
          ) : drafts.invalid > 0 ? (
            <span style={{ color: BAD }}>Montant illisible : écrire par exemple 12,50</span>
          ) : (
            <>Taper le coût d&apos;achat unitaire de chaque pièce (montant payé, en euros).</>
          )}
        </p>
        <label className="sr-only" htmlFor="cost-note">
          Note jointe aux coûts (facultatif)
        </label>
        <input
          id="cost-note"
          type="text"
          value={drafts.note}
          onChange={(e) => drafts.setNote(e.target.value.slice(0, 200))}
          placeholder="Note (facultatif) : lot, facture…"
          className={`${MONO} w-full rounded-md border-2 border-[#c6c2d8] bg-white px-2 py-1 text-[0.8125rem] sm:w-56`}
        />
        <PlasticButton active onClick={drafts.save} disabled={drafts.ready === 0 || drafts.pending}>
          {drafts.pending ? "Enregistrement…" : `Enregistrer${drafts.ready ? ` (${drafts.ready})` : ""}`}
        </PlasticButton>
        {onClose && (
          <PlasticButton onClick={onClose} disabled={drafts.pending}>
            Terminer
          </PlasticButton>
        )}
      </div>
    </div>
  );
}
