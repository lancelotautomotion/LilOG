"use client";

import { useDeferredValue, useEffect, useMemo, useState, useTransition } from "react";
import { MONO } from "@/components/y2k/kit";
import { StateBadge } from "@/components/admin/stock-view";
import { BAD, GOOD, PlasticButton, Thumb, fmtInt, fmtMoney } from "@/components/admin/ui";
import { createPurchaseLot } from "@/lib/actions/lot-actions";
import type { StockPayload } from "@/lib/admin/stock";
import { parseCostInput } from "@/lib/ops/costs";
import { categoryLabel, type StockLine } from "@/lib/ops/inventory";
import { ALLOCATIONS, ALLOCATION_LABELS, MAX_LOT_ITEMS, allocateLot, type Allocation } from "@/lib/ops/lots";
import { matchesQuery } from "@/lib/ops/stock-filter";

/* ══════════════════════════════════════════════════════════════
   Nouveau lot d'achat

   Louna décrit l'achat (nom, date, prix payé, frais), coche les pièces
   qu'il contient et voit aussitôt le coût de revient de chacune, au
   centime, calculé par la même fonction que le serveur. Le serveur
   refait tout à l'enregistrement : l'aperçu n'engage rien.
   ══════════════════════════════════════════════════════════════ */

const PAGE = 80;
const FIELD = `${MONO} w-full rounded-md border-2 border-[#c6c2d8] bg-white px-2 py-1.5 text-[1rem] text-[#1e1640] focus-visible:outline-2 focus-visible:outline-[#7147d4]`;

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className={`${MONO} block space-y-1 text-[0.8125rem] font-bold text-[#3b1d8f]`}>
      <span>
        {label}
        {hint && <span className="font-normal text-[#6b6785]"> · {hint}</span>}
      </span>
      {children}
    </label>
  );
}

export function LotForm({
  today,
  currency,
  taken,
  onCreated,
  onCancel,
}: {
  /** AAAA-MM-JJ, Paris. */
  today: string;
  currency: string;
  /** Variantes déjà dans un lot. */
  taken: ReadonlySet<string>;
  onCreated: (message: string) => void;
  onCancel: () => void;
}) {
  const [label, setLabel] = useState("");
  const [supplier, setSupplier] = useState("");
  const [purchasedOn, setPurchasedOn] = useState(today);
  const [total, setTotal] = useState("");
  const [fees, setFees] = useState("");
  const [allocation, setAllocation] = useState<Allocation>("equal");
  const [note, setNote] = useState("");
  const [picked, setPicked] = useState<Map<string, StockLine>>(new Map());
  const [query, setQuery] = useState("");
  const q = useDeferredValue(query);
  const [onlyMissing, setOnlyMissing] = useState(true);
  const [shown, setShown] = useState(PAGE);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  /* Les pièces viennent de l'inventaire (même lecture du catalogue, en cache). */
  const [stock, setStock] = useState<{ lines: StockLine[] } | { error: string } | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/admin/stock", { cache: "no-store" })
      .then(async (res) => {
        const json = (await res.json().catch(() => null)) as StockPayload | null;
        if (!res.ok || !json) throw new Error(`Erreur ${res.status}`);
        if (json.status !== "ok") throw new Error(json.message ?? "Inventaire indisponible.");
        if (!cancelled) setStock({ lines: json.lines });
      })
      .catch((err: unknown) => {
        if (!cancelled) setStock({ error: err instanceof Error ? err.message : "Inventaire indisponible." });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const candidates = useMemo(() => {
    if (!stock || "error" in stock) return [];
    return stock.lines
      .filter((l) => !taken.has(l.variantId) && (!onlyMissing || l.cost === null) && matchesQuery(l, q))
      .sort((a, b) => b.createdAt - a.createdAt || a.title.localeCompare(b.title));
  }, [stock, taken, onlyMissing, q]);

  const totalCents = parseCostInput(total);
  const feesCents = fees.trim() === "" ? 0 : parseCostInput(fees);
  const items = useMemo(() => [...picked.values()], [picked]);
  const parts = useMemo(() => {
    if (totalCents === null || feesCents === null || items.length === 0) return null;
    return allocateLot(
      totalCents + feesCents,
      items.map((l) => ({
        variantId: l.variantId,
        productId: l.productId,
        priceCents: l.price !== null ? Math.round(l.price * 100) : null,
      })),
      allocation,
    );
  }, [totalCents, feesCents, items, allocation]);
  const replaced = items.filter((l) => l.cost !== null).length;

  const toggle = (l: StockLine) => {
    setError(null);
    setPicked((m) => {
      const next = new Map(m);
      if (next.has(l.variantId)) next.delete(l.variantId);
      else if (next.size < MAX_LOT_ITEMS) next.set(l.variantId, l);
      return next;
    });
  };
  const pickAll = () =>
    setPicked((m) => {
      const next = new Map(m);
      for (const l of candidates) if (next.size < MAX_LOT_ITEMS) next.set(l.variantId, l);
      return next;
    });

  const problem = !label.trim()
    ? "Donner un nom au lot."
    : totalCents === null
      ? "Indiquer le prix payé (exemple : 200 ou 199,90)."
      : feesCents === null
        ? "Frais illisibles (exemple : 12,50)."
        : items.length === 0
          ? "Cocher les pièces du lot."
          : parts === null
            ? "Répartition au prix impossible : une pièce cochée n'a pas de prix de vente."
            : null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (problem || pending) return;
    start(async () => {
      const res = await createPurchaseLot({
        label,
        supplier,
        purchasedOn,
        total,
        fees,
        allocation,
        note,
        items: items.map((l) => ({ variantId: l.variantId, productId: l.productId })),
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onCreated(
        `Lot « ${label.trim()} » créé : ${res.pieces} pièce${res.pieces > 1 ? "s" : ""} valorisée${res.pieces > 1 ? "s" : ""}.`,
      );
    });
  };

  const visible = candidates.slice(0, shown);

  return (
    <form onSubmit={submit} className="space-y-4" aria-label="Nouveau lot d'achat">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Field label="Nom du lot">
          <input
            className={FIELD}
            value={label}
            maxLength={80}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Vide-dressing Lyon"
            required
          />
        </Field>
        <Field label="Source" hint="facultatif">
          <input
            className={FIELD}
            value={supplier}
            maxLength={80}
            onChange={(e) => setSupplier(e.target.value)}
            placeholder="Vinted, friperie, particulier…"
          />
        </Field>
        <Field label="Date d'achat">
          <input
            type="date"
            className={FIELD}
            value={purchasedOn}
            max={today}
            onChange={(e) => setPurchasedOn(e.target.value)}
            required
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Prix payé">
            <input
              className={`${FIELD} text-right tabular-nums`}
              inputMode="decimal"
              value={total}
              onChange={(e) => setTotal(e.target.value.slice(0, 12))}
              placeholder="€"
              aria-invalid={(total !== "" && totalCents === null) || undefined}
              required
            />
          </Field>
          <Field label="Frais" hint="port…">
            <input
              className={`${FIELD} text-right tabular-nums`}
              inputMode="decimal"
              value={fees}
              onChange={(e) => setFees(e.target.value.slice(0, 12))}
              placeholder="0"
              aria-invalid={feesCents === null || undefined}
            />
          </Field>
        </div>
      </div>

      <fieldset className={`${MONO} flex flex-wrap items-center gap-x-4 gap-y-2 text-[0.875rem] text-[#1e1640]`}>
        <legend className="mb-1 text-[0.8125rem] font-bold text-[#3b1d8f]">Répartition du coût sur les pièces</legend>
        {ALLOCATIONS.map((a) => (
          <label key={a} className="flex cursor-pointer items-center gap-1.5">
            <input type="radio" name="allocation" checked={allocation === a} onChange={() => setAllocation(a)} />
            {ALLOCATION_LABELS[a]}
          </label>
        ))}
        <input
          className={`${FIELD} !text-[0.875rem] sm:max-w-sm`}
          value={note}
          maxLength={200}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Note (facultatif)"
          aria-label="Note sur le lot (facultatif)"
        />
      </fieldset>

      {/* ── Pièces ── */}
      <div className="space-y-2 rounded-xl border-2 border-[#ece9f5] bg-white p-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            className={`${FIELD} !w-auto min-w-0 flex-1 !text-[0.875rem]`}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setShown(PAGE);
            }}
            placeholder="Chercher une pièce (titre, SKU, type…)"
            aria-label="Chercher une pièce"
          />
          <label className={`${MONO} flex cursor-pointer items-center gap-1.5 text-[0.8125rem] text-[#1e1640]`}>
            <input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} />
            sans coût seulement
          </label>
          <PlasticButton onClick={pickAll} disabled={candidates.length === 0}>
            Tout cocher ({fmtInt(Math.min(candidates.length, MAX_LOT_ITEMS))})
          </PlasticButton>
          {picked.size > 0 && <PlasticButton onClick={() => setPicked(new Map())}>Tout décocher</PlasticButton>}
        </div>

        {!stock ? (
          <p className={`${MONO} animate-pulse py-3 text-[0.875rem] text-[#4a4566]`}>Lecture de l&apos;inventaire…</p>
        ) : "error" in stock ? (
          <p className={`${MONO} py-3 text-[0.875rem]`} style={{ color: BAD }}>
            ⚠ {stock.error}
          </p>
        ) : candidates.length === 0 ? (
          <p className={`${MONO} py-3 text-[0.875rem] text-[#4a4566]`}>
            Aucune pièce disponible pour un lot avec ces critères (une pièce n&apos;entre que dans un seul lot).
          </p>
        ) : (
          <ul className="max-h-[28rem] divide-y divide-[#ece9f5] overflow-y-auto">
            {visible.map((l) => {
              const on = picked.has(l.variantId);
              const part = on && parts ? parts.get(l.variantId) : undefined;
              return (
                <li key={l.variantId}>
                  <label
                    className={`flex cursor-pointer items-center gap-2.5 px-1 py-1.5 ${on ? "bg-[#f4f0ff]" : "hover:bg-[#faf8ff]"}`}
                  >
                    <input type="checkbox" checked={on} onChange={() => toggle(l)} className="h-4 w-4 shrink-0" />
                    <Thumb src={l.image} alt="" />
                    <span className="min-w-0 flex-1">
                      <span className={`${MONO} block truncate text-[0.875rem] font-bold text-[#1e1640]`}>
                        {l.title}
                        {l.variant && <span className="font-normal text-[#6b6785]"> · {l.variant}</span>}
                      </span>
                      <span className={`${MONO} block text-[0.75rem] text-[#6b6785]`}>
                        {categoryLabel(l.category)} ·{" "}
                        {l.price !== null ? fmtMoney(l.price, currency, true) : "sans prix"}
                        {l.cost !== null && <> · coût actuel {fmtMoney(l.cost, currency, true)}</>}
                      </span>
                    </span>
                    <StateBadge state={l.state} />
                    <span className={`${MONO} w-20 shrink-0 text-right text-[0.875rem] font-bold tabular-nums`}>
                      {part !== undefined ? fmtMoney(part / 100, currency, true) : ""}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
        {candidates.length > shown && (
          <div className="flex justify-center">
            <PlasticButton onClick={() => setShown((n) => n + PAGE)}>
              Afficher plus ({fmtInt(candidates.length - shown)} restantes)
            </PlasticButton>
          </div>
        )}
      </div>

      {/* ── Récapitulatif et envoi ── */}
      <div className="sticky bottom-3 z-30">
        <div className="flex flex-wrap items-center gap-2 rounded-xl border-2 border-[#2a1370] bg-white/95 p-2.5 shadow-[4px_4px_0_rgba(24,12,58,0.35)] backdrop-blur">
          <p className={`${MONO} min-w-0 flex-1 text-[0.875rem] text-[#1e1640]`} role="status" aria-live="polite">
            {error ? (
              <span style={{ color: BAD }}>⚠ {error}</span>
            ) : problem ? (
              <span className="text-[#4a4566]">{problem}</span>
            ) : (
              <>
                <b>{fmtInt(items.length)}</b> pièce{items.length > 1 ? "s" : ""} ·{" "}
                <b>{fmtMoney(((totalCents ?? 0) + (feesCents ?? 0)) / 100, currency, true)}</b> à répartir, soit{" "}
                {fmtMoney(((totalCents ?? 0) + (feesCents ?? 0)) / 100 / items.length, currency, true)} en moyenne
                {replaced > 0 && (
                  <span style={{ color: "#5c4300" }}>
                    {" "}
                    · {replaced} coût{replaced > 1 ? "s" : ""} déjà saisi{replaced > 1 ? "s" : ""} remplacé
                    {replaced > 1 ? "s" : ""} par celui du lot
                  </span>
                )}
                <span style={{ color: GOOD }}> ✓</span>
              </>
            )}
          </p>
          <PlasticButton type="submit" active disabled={!!problem || pending}>
            {pending ? "Création…" : "Créer le lot"}
          </PlasticButton>
          <PlasticButton onClick={onCancel} disabled={pending}>
            Annuler
          </PlasticButton>
        </div>
      </div>
    </form>
  );
}
