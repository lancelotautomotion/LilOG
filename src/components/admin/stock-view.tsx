"use client";

import { useDeferredValue, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LCD, MONO, PINK } from "@/components/y2k/kit";
import { ConsoleShell } from "@/components/admin/console-shell";
import { CockpitTile } from "@/components/admin/overview-view";
import { CostField, SaveBar, useCostDrafts, type CostDrafts } from "@/components/admin/cost-entry";
import { Notices, SyncStatus } from "@/components/admin/period-bar";
import {
  BAD,
  GOOD,
  Panel,
  PlasticButton,
  SectionMessage,
  Skeleton,
  Thumb,
  fmtInt,
  fmtMoney,
  fmtPct,
} from "@/components/admin/ui";
import { usePeriodResource } from "@/components/admin/use-period-resource";
import type { StockPayload } from "@/lib/admin/stock";
import {
  UNKNOWN_SIZE,
  byCategory,
  categoryKeys,
  categoryLabel,
  sizeKey,
  sizesOf,
  summarize,
  type CategoryStock,
  type StockLine,
  type StockSummary,
} from "@/lib/ops/inventory";
import {
  DEFAULT_FILTER,
  SORTS,
  SORT_LABELS,
  STATE_FILTERS,
  STATE_LABELS,
  listLines,
  scopeLines,
  sortLines,
  stockFilterQuery,
  type StockFilter,
} from "@/lib/ops/stock-filter";

/* ══════════════════════════════════════════════════════════════
   02 · INVENTORY & STOCK

   Trois étages, du plus synthétique au plus détaillé :
   1. les chiffres du stock (pièces, valeurs, coûts manquants) ;
   2. la matrice rayon × taille, cliquable ;
   3. l'inventaire pièce par pièce, filtré, avec ses liens, où se
      saisissent les coûts d'achat (mode « saisie », en série).
   Tous les chiffres suivent les filtres de rayon, de taille et de
   recherche, calculés par les mêmes fonctions que le serveur.
   ══════════════════════════════════════════════════════════════ */

const PAGE = 60;

function useStockFilter(initial: StockFilter) {
  const pathname = usePathname();
  const [filter, setFilter] = useState<StockFilter>(initial);
  const update = (patch: Partial<StockFilter>) => {
    const next = { ...filter, ...patch };
    setFilter(next);
    const q = stockFilterQuery(next);
    window.history.replaceState(null, "", q ? `${pathname}?${q}` : pathname);
  };
  return { filter, update };
}

/* ── Chiffres ─────────────────────────────────────────────────────────── */

function StockTiles({ s, currency, hasCosts }: { s: StockSummary; currency: string; hasCosts: boolean }) {
  return (
    <>
      <CockpitTile
        label="Pièces en stock"
        value={fmtInt(s.pieces)}
        sub={
          <>
            {fmtInt(s.references)} référence{s.references > 1 ? "s" : ""}
            {s.variants !== s.references && <> · {fmtInt(s.variants)} variantes</>}
          </>
        }
      />
      <CockpitTile
        label="Valeur commerciale"
        value={fmtMoney(s.commercialValue, currency)}
        sub={
          <>
            prix de vente affichés
            {s.unpricedPieces > 0 && <> · {fmtInt(s.unpricedPieces)} pièce(s) sans prix</>}
          </>
        }
      />
      <CockpitTile
        label="Valeur d'achat"
        value={s.costedPieces > 0 ? fmtMoney(s.acquisitionValue, currency) : "—"}
        sub={
          s.costedPieces > 0 ? (
            <>
              coût connu pour {fmtPct(s.costCoverage)} des pièces ({fmtInt(s.costedPieces)}/{fmtInt(s.pieces)})
            </>
          ) : (
            <>aucun coût d&apos;achat saisi pour ces pièces</>
          )
        }
      />
      <CockpitTile
        label="Marge potentielle"
        value={s.potentialMargin !== null ? fmtMoney(s.potentialMargin, currency) : "—"}
        sub={
          s.potentialMargin !== null ? (
            <>
              {fmtPct(s.potentialMarginRate)} du prix · sur {fmtInt(s.costedPieces)} pièce(s) au coût connu
            </>
          ) : (
            <>calculée dès qu&apos;un coût d&apos;achat est connu</>
          )
        }
      />
      <div className="col-span-2 xl:col-span-1">
        <CockpitTile
          label="Coûts inconnus"
          value={fmtInt(s.missingCostPieces)}
          tone={s.missingCostPieces > 0 && hasCosts ? "alert" : undefined}
          sub={
            s.missingCostPieces > 0 ? (
              <>
                pièce(s) sur {fmtInt(s.missingCostReferences)} fiche(s) · {fmtMoney(s.missingCostValue, currency)} de
                stock à valoriser
              </>
            ) : s.pieces > 0 ? (
              <span style={{ color: GOOD }}>✓ tout le stock a un coût d&apos;achat</span>
            ) : (
              <>aucune pièce dans ce filtre</>
            )
          }
        />
      </div>
    </>
  );
}

function Signal({
  count,
  label,
  onClick,
  active,
}: {
  count: number;
  label: string;
  onClick: () => void;
  active: boolean;
}) {
  if (count === 0) return null;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`${MONO} cursor-pointer rounded-full border-2 px-3 py-1 text-[0.8125rem] font-bold transition-colors ${
        active
          ? "border-[#2a1370] bg-[#7147d4] text-white"
          : "border-[#e9c46a] bg-[#fff8dc] text-[#5c4300] hover:bg-[#ffefb3]"
      }`}
    >
      <span className={`${LCD} text-[1.0625rem]`}>{fmtInt(count)}</span> {label}
    </button>
  );
}

/* ── Matrice rayon × taille ──────────────────────────────────────────── */

function SizeStrip({
  cat,
  filter,
  onPick,
}: {
  cat: CategoryStock;
  filter: StockFilter;
  onPick: (size: string | null) => void;
}) {
  const max = Math.max(1, ...cat.sizes.map((c) => c.pieces));
  const rowActive = filter.cat === cat.key;
  return (
    <div className="flex snap-x gap-1.5 overflow-x-auto pb-1 [scrollbar-width:thin]">
      {cat.sizes.map((c) => {
        const unknown = c.size === UNKNOWN_SIZE;
        const selected = rowActive && filter.size === c.size;
        const h = Math.max(8, Math.round((c.pieces / max) * 100));
        return (
          <button
            key={c.size}
            type="button"
            onClick={() => onPick(selected ? null : c.size)}
            aria-pressed={selected}
            title={`${cat.label} · ${unknown ? "taille non renseignée" : `taille ${c.size}`} : ${c.pieces} pièce(s)`}
            className={`group flex w-[3.25rem] shrink-0 snap-start cursor-pointer flex-col items-center gap-1 rounded-lg border-2 px-1 pt-1.5 pb-1 transition-all ${
              selected
                ? "border-[#2a1370] bg-[#efe9ff] shadow-[2px_2px_0_rgba(24,12,58,0.35)]"
                : unknown
                  ? "border-dashed border-[#f0a8bd] bg-[#fff4f7] hover:border-[#d3164a]"
                  : "border-[#e2def0] bg-white hover:-translate-y-0.5 hover:border-[#7147d4]"
            }`}
          >
            <span className={`${LCD} text-[1.25rem] leading-none`} style={{ color: unknown ? BAD : "#1e1640" }}>
              {c.pieces}
            </span>
            <span className="flex h-9 w-full items-end justify-center" aria-hidden>
              <span
                className="w-5 rounded-t-[3px]"
                style={{
                  height: `${h}%`,
                  background: unknown ? "#f0a8bd" : "linear-gradient(180deg, #ff3fb0 0%, #7147d4 100%)",
                  opacity: unknown ? 1 : 0.35 + 0.65 * (c.pieces / max),
                }}
              />
            </span>
            <span
              className={`${MONO} max-w-full truncate text-[0.75rem] font-bold`}
              style={{
                color: unknown ? BAD : selected ? "#3b1d8f" : "#4a4566",
              }}
            >
              {unknown ? "?" : c.size}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function SizeMatrix({
  cats,
  filter,
  currency,
  onPick,
}: {
  cats: CategoryStock[];
  filter: StockFilter;
  currency: string;
  onPick: (cat: string | null, size: string | null) => void;
}) {
  const rows = cats.filter((c) => c.summary.pieces > 0);
  if (rows.length === 0) {
    return <p className={`${MONO} text-[0.9375rem] text-[#4a4566]`}>Aucune pièce en stock dans ce filtre.</p>;
  }
  return (
    <div className="grid grid-cols-1 gap-2.5 xl:grid-cols-2">
      {rows.map((cat) => {
        const active = filter.cat === cat.key;
        return (
          <div
            key={cat.key}
            className={`flex min-w-0 flex-col gap-2 rounded-xl border-2 p-2.5 ${
              active ? "border-[#7147d4] bg-[#faf8ff]" : "border-[#ece9f5] bg-white/80"
            }`}
          >
            <button
              type="button"
              onClick={() => onPick(active && !filter.size ? null : cat.key, null)}
              aria-pressed={active && !filter.size}
              className="flex cursor-pointer flex-wrap items-baseline gap-x-3 text-left"
              title={`Filtrer l'inventaire sur ${cat.label}`}
            >
              <span className={`${MONO} text-[0.875rem] font-bold tracking-[0.08em] text-[#3b1d8f] uppercase`}>
                {cat.label}
              </span>
              <span className={`${MONO} text-[0.8125rem] text-[#6b6785]`}>
                <b className="text-[#1e1640]">{fmtInt(cat.summary.pieces)}</b> pièce{cat.summary.pieces > 1 ? "s" : ""}{" "}
                · {fmtMoney(cat.summary.commercialValue, currency)}
              </span>
            </button>
            <SizeStrip cat={cat} filter={filter} onPick={(size) => onPick(cat.key, size)} />
          </div>
        );
      })}
      <p className={`${MONO} text-[0.8125rem] text-[#6b6785] xl:col-span-2`}>
        Cliquer un rayon ou une taille filtre l&apos;inventaire ci-dessous. <span style={{ color: BAD }}>?</span> =
        taille non renseignée sur la fiche.
      </p>
    </div>
  );
}

/* ── Inventaire détaillé ─────────────────────────────────────────────── */

const STATE_BADGE: Record<StockLine["state"], { label: string; bg: string; fg: string }> = {
  stock: { label: "en stock", bg: "#e3f7ec", fg: "#0b6b3d" },
  draft: { label: "brouillon", bg: "#efe9ff", fg: "#3b1d8f" },
  untracked: { label: "non suivie", bg: "#fff8dc", fg: "#5c4300" },
  sold: { label: "vendue", bg: "#f1f0f5", fg: "#5b5872" },
};

export function StateBadge({ state }: { state: StockLine["state"] }) {
  const b = STATE_BADGE[state];
  return (
    <span
      className={`${MONO} inline-block rounded-full px-2 py-0.5 text-[0.75rem] font-bold whitespace-nowrap`}
      style={{ background: b.bg, color: b.fg }}
    >
      {b.label}
    </span>
  );
}

function Links({ l, adminBase }: { l: StockLine; adminBase: string | null }) {
  return (
    <span className={`${MONO} flex flex-wrap gap-x-3 gap-y-1 text-[0.8125rem] font-bold text-[#5b2fb8]`}>
      <Link href={`/admin/stock/${l.productId}`} className="hover:underline" title="Coûts et historique de la pièce">
        détail
      </Link>
      {l.state !== "draft" && (
        <a href={`/products/${l.handle}`} target="_blank" rel="noopener noreferrer" className="hover:underline">
          site ↗
        </a>
      )}
      {adminBase && (
        <a
          href={`${adminBase}/products/${l.productId}`}
          target="_blank"
          rel="noopener noreferrer"
          className="hover:underline"
        >
          Shopify ↗
        </a>
      )}
    </span>
  );
}

function SizeText({ size }: { size: string | null }) {
  return size === null ? (
    <span className="font-bold" style={{ color: BAD }}>
      ?
    </span>
  ) : (
    <>{size}</>
  );
}

function CostCell({ l, currency, drafts }: { l: StockLine; currency: string; drafts: CostDrafts | null }) {
  if (drafts) {
    return (
      <CostField
        target={{ variantId: l.variantId, productId: l.productId, current: l.cost }}
        drafts={drafts}
        label={`Coût d'achat : ${l.title}${l.variant ? ` (${l.variant})` : ""}`}
        currency={currency}
      />
    );
  }
  return l.cost === null ? <span style={{ color: BAD }}>inconnu</span> : <>{fmtMoney(l.cost, currency, true)}</>;
}

function money(v: number | null, currency: string) {
  return v === null ? <span className="text-[#9a95b3]">—</span> : fmtMoney(v, currency, true);
}

function Inventory({
  rows,
  currency,
  adminBase,
  drafts,
}: {
  rows: StockLine[];
  currency: string;
  adminBase: string | null;
  /** Présent en mode saisie : la colonne Coût devient un champ. */
  drafts: CostDrafts | null;
}) {
  const [shown, setShown] = useState(PAGE);
  const visible = rows.slice(0, shown);
  if (rows.length === 0) {
    return <p className={`${MONO} py-4 text-[0.9375rem] text-[#4a4566]`}>Aucune pièce ne correspond à ces filtres.</p>;
  }
  return (
    <>
      {/* Téléphone : une carte par pièce. */}
      <ul className="space-y-2 md:hidden">
        {visible.map((l) => (
          <li key={l.variantId} className="flex gap-3 rounded-xl border-2 border-[#ece9f5] bg-white p-2.5">
            <Thumb src={l.image} alt="" />
            <div className="min-w-0 flex-1 space-y-1">
              <p className={`${MONO} text-[0.9375rem] leading-snug font-bold text-[#1e1640]`}>
                {l.title}
                {l.variant && <span className="font-normal text-[#6b6785]"> · {l.variant}</span>}
              </p>
              <p className={`${MONO} text-[0.8125rem] text-[#4a4566]`}>
                {categoryLabel(l.category)} · T. <SizeText size={l.size} /> · qté {l.quantity ?? "?"} · {l.ageDays} j
              </p>
              <p className={`${MONO} text-[0.875rem] text-[#1e1640]`}>
                {money(l.price, currency)}
                <span className="text-[#6b6785]"> · coût </span>
                <CostCell l={l} currency={currency} drafts={drafts} />
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <StateBadge state={l.state} />
                <Links l={l} adminBase={adminBase} />
              </div>
            </div>
          </li>
        ))}
      </ul>

      {/* Écran large : tableau. */}
      <div className="hidden overflow-x-auto md:block">
        <table className={`${MONO} w-full border-collapse text-left text-[0.875rem]`}>
          <caption className="sr-only">Inventaire détaillé, une ligne par variante</caption>
          <thead>
            <tr className="border-b-2 border-[#d6d2e6] text-[0.75rem] tracking-[0.08em] text-[#5b2fb8] uppercase">
              <th scope="col" className="py-2 pr-3">
                Pièce
              </th>
              <th scope="col" className="px-2 py-2">
                Rayon
              </th>
              <th scope="col" className="px-2 py-2">
                Taille
              </th>
              <th scope="col" className="px-2 py-2 text-right">
                Qté
              </th>
              <th scope="col" className="px-2 py-2 text-right">
                Prix
              </th>
              <th scope="col" className="px-2 py-2 text-right">
                Coût
              </th>
              <th scope="col" className="px-2 py-2 text-right">
                Marge
              </th>
              <th scope="col" className="px-2 py-2 text-right">
                En ligne
              </th>
              <th scope="col" className="px-2 py-2">
                État
              </th>
              <th scope="col" className="py-2 pl-2">
                Ouvrir
              </th>
            </tr>
          </thead>
          <tbody>
            {visible.map((l) => {
              const margin = l.cost !== null && l.price !== null ? l.price - l.cost : null;
              return (
                <tr key={l.variantId} className="border-b border-[#ece9f5] align-middle hover:bg-[#faf8ff]">
                  <td className="py-1.5 pr-3">
                    <div className="flex min-w-[16rem] items-center gap-2.5">
                      <Thumb src={l.image} alt="" />
                      <div className="min-w-0">
                        <p className="truncate font-bold text-[#1e1640]" title={l.title}>
                          {l.title}
                        </p>
                        <p className="truncate text-[0.75rem] text-[#6b6785]">
                          {[l.variant, l.sku, l.productType].filter(Boolean).join(" · ") || "—"}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="px-2 py-1.5 whitespace-nowrap text-[#4a4566]">{categoryLabel(l.category)}</td>
                  <td className="px-2 py-1.5 font-bold text-[#1e1640]">
                    <SizeText size={l.size} />
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums">
                    {l.quantity ?? <span title="non suivie">?</span>}
                  </td>
                  <td className="px-2 py-1.5 text-right whitespace-nowrap tabular-nums">{money(l.price, currency)}</td>
                  <td className="px-2 py-1.5 text-right whitespace-nowrap tabular-nums">
                    <CostCell l={l} currency={currency} drafts={drafts} />
                  </td>
                  <td className="px-2 py-1.5 text-right whitespace-nowrap tabular-nums">
                    {margin === null ? (
                      <span className="text-[#9a95b3]">—</span>
                    ) : (
                      <span style={{ color: margin < 0 ? BAD : GOOD }}>{fmtMoney(margin, currency, true)}</span>
                    )}
                  </td>
                  <td className="px-2 py-1.5 text-right whitespace-nowrap tabular-nums text-[#4a4566]">
                    {l.ageDays} j
                  </td>
                  <td className="px-2 py-1.5">
                    <StateBadge state={l.state} />
                  </td>
                  <td className="py-1.5 pl-2">
                    <Links l={l} adminBase={adminBase} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {rows.length > shown && (
        <div className="flex justify-center pt-3">
          <PlasticButton onClick={() => setShown((n) => n + PAGE)}>
            Afficher {Math.min(PAGE, rows.length - shown)} de plus ({fmtInt(rows.length - shown)} restantes)
          </PlasticButton>
        </div>
      )}
    </>
  );
}

const SELECT = `${MONO} rounded-lg border-2 border-[#c6c2d8] bg-white px-2 py-1.5 text-[0.875rem] text-[#1e1640] focus-visible:outline-2 focus-visible:outline-[#7147d4]`;

function FilterBar({
  filter,
  update,
  sizes,
  counts,
}: {
  filter: StockFilter;
  update: (p: Partial<StockFilter>) => void;
  sizes: string[];
  counts: Record<string, number>;
}) {
  const dirty = stockFilterQuery({ ...filter, sort: DEFAULT_FILTER.sort }) !== "";
  return (
    <div className="space-y-2.5 pb-3">
      <div role="group" aria-label="Disponibilité" className="flex flex-wrap gap-1.5">
        {STATE_FILTERS.map((s) => (
          <PlasticButton
            key={s}
            active={filter.state === s}
            aria-pressed={filter.state === s}
            onClick={() => update({ state: s })}
          >
            {STATE_LABELS[s]} <span className="opacity-70">{fmtInt(counts[s] ?? 0)}</span>
          </PlasticButton>
        ))}
        <PlasticButton
          active={filter.cost === "missing"}
          aria-pressed={filter.cost === "missing"}
          onClick={() => update({ cost: filter.cost === "missing" ? "all" : "missing" })}
          title="Ne montrer que les pièces sans coût d'achat"
        >
          Coût inconnu seulement
        </PlasticButton>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="sr-only" htmlFor="stock-cat">
          Rayon
        </label>
        <select
          id="stock-cat"
          className={SELECT}
          value={filter.cat ?? ""}
          onChange={(e) => update({ cat: e.target.value || null, size: null })}
        >
          <option value="">Tous les rayons</option>
          {categoryKeys().map((k) => (
            <option key={k} value={k}>
              {categoryLabel(k)}
            </option>
          ))}
        </select>
        <label className="sr-only" htmlFor="stock-size">
          Taille
        </label>
        <select
          id="stock-size"
          className={SELECT}
          value={filter.size ?? ""}
          onChange={(e) => update({ size: e.target.value || null })}
        >
          <option value="">Toutes tailles</option>
          {sizes.map((s) => (
            <option key={s} value={s}>
              {s === UNKNOWN_SIZE ? "Taille non renseignée" : s}
            </option>
          ))}
          {filter.size && !sizes.includes(filter.size) && <option value={filter.size}>{filter.size}</option>}
        </select>
        <label className="sr-only" htmlFor="stock-q">
          Rechercher une pièce
        </label>
        <input
          id="stock-q"
          type="search"
          value={filter.q}
          onChange={(e) => update({ q: e.target.value.slice(0, 60) })}
          placeholder="Rechercher (titre, SKU, type)…"
          className={`${SELECT} order-first w-full min-w-0 sm:order-none sm:w-auto sm:max-w-xs sm:flex-1`}
        />
        <label className="sr-only" htmlFor="stock-sort">
          Trier
        </label>
        <select
          id="stock-sort"
          className={SELECT}
          value={filter.sort}
          onChange={(e) => update({ sort: e.target.value as StockFilter["sort"] })}
        >
          {SORTS.map((s) => (
            <option key={s} value={s}>
              {SORT_LABELS[s]}
            </option>
          ))}
        </select>
        {dirty && (
          <PlasticButton onClick={() => update({ ...DEFAULT_FILTER, sort: filter.sort })}>
            ✕ Réinitialiser
          </PlasticButton>
        )}
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════════════ */

export function StockView({ email, initial }: { email: string; initial: StockFilter }) {
  const res = usePeriodResource<StockPayload>("/api/admin/stock");
  const p = res.shown;
  const currency = p?.currency ?? "EUR";
  const { filter, update } = useStockFilter(initial);
  const q = useDeferredValue(filter.q);
  const [editing, setEditing] = useState(false);
  const drafts = useCostDrafts(res.refresh);
  const canEdit = p?.status === "ok" && p.costEntry;

  const lines = useMemo(() => p?.lines ?? [], [p]);
  /* Recherche seule : la matrice montre tous les rayons et toutes les tailles. */
  const searched = useMemo(() => scopeLines(lines, { cat: null, size: null, q }), [lines, q]);
  const scoped = useMemo(
    () => scopeLines(searched, { cat: filter.cat, size: filter.size, q: "" }),
    [searched, filter.cat, filter.size],
  );
  const summary = useMemo(() => summarize(scoped), [scoped]);
  const cats = useMemo(() => byCategory(searched), [searched]);
  const sizeOptions = useMemo(
    () => sizesOf(filter.cat ? searched.filter((l) => l.category === filter.cat) : searched).map((c) => c.size),
    [searched, filter.cat],
  );
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: scoped.length };
    for (const l of scoped) c[l.state] = (c[l.state] ?? 0) + 1;
    return c;
  }, [scoped]);
  const rows = useMemo(
    () =>
      sortLines(listLines(scoped, { state: filter.state, cost: filter.cost }), filter.sort),
    [scoped, filter.state, filter.cost, filter.sort],
  );
  const missingSize = useMemo(
    () =>
      searched
        .filter((l) => l.state === "stock" && sizeKey(l.size) === UNKNOWN_SIZE)
        .reduce((n, l) => n + (l.quantity ?? 0), 0),
    [searched],
  );
  const all = useMemo(() => summarize(searched), [searched]);

  const toInventory = () => document.getElementById("inventaire")?.scrollIntoView({ behavior: "smooth", block: "start" });
  const pick = (cat: string | null, size: string | null) => {
    update({ cat, size, state: "stock" });
    toInventory();
  };
  const startEntry = () => {
    update({ state: "stock", cost: "missing" });
    setEditing(true);
    toInventory();
  };
  const stopEntry = () => {
    setEditing(false);
    drafts.reset();
  };

  return (
    <ConsoleShell
      active="stock"
      email={email}
      status={<SyncStatus loading={res.loading} generatedAt={res.payload?.generatedAt} />}
      actions={
        <PlasticButton onClick={res.refresh} disabled={res.refreshing} title="Relire le catalogue Shopify sans cache">
          ↻ Actualiser
        </PlasticButton>
      }
    >
      {res.fatal && (
        <div className="space-y-2">
          <SectionMessage tone="error">{res.fatal}</SectionMessage>
          <PlasticButton onClick={res.refresh}>Réessayer</PlasticButton>
        </div>
      )}

      {p && p.status !== "ok" ? (
        <SectionMessage tone={p.status === "unconfigured" ? "off" : "error"}>{p.message}</SectionMessage>
      ) : (
        <>
          {p && <Notices notices={p.notices} />}

          {(filter.cat || filter.size || filter.q) && p && (
            <p className={`${MONO} text-[0.875rem] text-[#2b0f6b]`}>
              Filtre :{" "}
              <b>
                {[
                  filter.cat && categoryLabel(filter.cat),
                  filter.size && (filter.size === UNKNOWN_SIZE ? "taille non renseignée" : `taille ${filter.size}`),
                  filter.q && `« ${filter.q} »`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </b>
            </p>
          )}

          <section aria-label="Chiffres du stock" className="grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-5">
            {p ? (
              <StockTiles s={summary} currency={currency} hasCosts={p.hasCosts} />
            ) : (
              Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-32" />)
            )}
          </section>

          {p && (
            <div className="flex flex-wrap gap-2" aria-label="Points d'attention">
              {canEdit && (
                <Signal
                  count={all.missingCostPieces}
                  label="coût(s) d'achat à saisir"
                  active={editing && filter.cost === "missing"}
                  onClick={startEntry}
                />
              )}
              <Signal
                count={missingSize}
                label="pièce(s) sans taille"
                active={filter.size === UNKNOWN_SIZE && !filter.cat}
                onClick={() => pick(null, UNKNOWN_SIZE)}
              />
              <Signal
                count={all.untrackedReferences}
                label="fiche(s) à quantité non suivie"
                active={filter.state === "untracked"}
                onClick={() => update({ state: "untracked", cat: null, size: null })}
              />
              <Signal
                count={all.draftReferences}
                label="brouillon(s) en préparation"
                active={filter.state === "draft"}
                onClick={() => update({ state: "draft", cat: null, size: null })}
              />
            </div>
          )}

          <Panel
            title="SIZE_MATRIX.MTX — Stock par rayon et par taille"
            icon="📐"
            state={p ? { status: "ok", data: cats } : undefined}
            loading={res.loading && !!p}
          >
            {(data) => <SizeMatrix cats={data} filter={filter} currency={currency} onPick={pick} />}
          </Panel>

          <div id="inventaire" className="scroll-mt-32">
            <Panel
              title="INVENTORY.DB — Inventaire détaillé"
              icon="🗄️"
              state={p ? { status: "ok", data: rows } : undefined}
              loading={res.loading && !!p}
            >
              {(data) => (
                <>
                  <FilterBar filter={filter} update={update} sizes={sizeOptions} counts={counts} />
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
                    <p className={`${MONO} text-[0.8125rem] text-[#6b6785]`}>
                      {fmtInt(data.length)} ligne{data.length > 1 ? "s" : ""} · une par variante
                      {filter.state === "untracked" &&
                        " · Shopify ne suit pas la quantité de ces fiches : elle reste inconnue"}
                    </p>
                    <PlasticButton
                      active={editing}
                      aria-pressed={editing}
                      onClick={editing ? stopEntry : () => setEditing(true)}
                      disabled={!canEdit}
                      title={
                        canEdit
                          ? "La colonne Coût devient un champ de saisie"
                          : "Saisie indisponible : base interne non configurée ou injoignable"
                      }
                    >
                      {editing ? "✓ Fin de la saisie" : "✎ Saisir des coûts"}
                    </PlasticButton>
                  </div>
                  <Inventory
                    key={`${stockFilterQuery(filter)}|${q}`}
                    rows={data}
                    currency={currency}
                    adminBase={p?.adminBase ?? null}
                    drafts={editing && canEdit ? drafts : null}
                  />
                  {editing && canEdit && <SaveBar drafts={drafts} onClose={stopEntry} />}
                </>
              )}
            </Panel>
          </div>
        </>
      )}

      <p className={`${LCD} pt-4 text-center text-[1.25rem] text-[#2b0f6b]/70`}>
        ◆ stock lu sur Shopify · <span style={{ color: PINK }}>coûts</span> tenus par la console ◆
      </p>
    </ConsoleShell>
  );
}
