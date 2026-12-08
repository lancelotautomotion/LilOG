"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { MONO } from "@/components/y2k/kit";
import { ConsoleShell } from "@/components/admin/console-shell";
import { CostField, SaveBar, useCostDrafts } from "@/components/admin/cost-entry";
import { Notices } from "@/components/admin/period-bar";
import { BAD, Card, GOOD, Label, Panel, SectionMessage, Thumb, fmtDateTime, fmtMoney } from "@/components/admin/ui";
import type { ProductDetail } from "@/lib/admin/product-detail";
import { categoryLabel } from "@/lib/ops/inventory";

/* ══════════════════════════════════════════════════════════════
   02 · une pièce — coût d'achat de chaque variante, saisie, et
   historique complet (rien ne s'efface : une saisie remplace la
   précédente, qui reste lisible ici).
   ══════════════════════════════════════════════════════════════ */

const STATUS_LABEL: Record<string, string> = {
  ACTIVE: "en ligne",
  DRAFT: "brouillon",
  ARCHIVED: "archivée",
  UNLISTED: "non listée",
};

const REASON_LABEL: Record<string, string> = { saisie: "saisie", correction: "correction", lot: "lot d'achat" };

function Back() {
  return (
    <p className={`${MONO} text-[0.875rem] font-bold text-[#5b2fb8]`}>
      <Link href="/admin/stock" className="hover:underline">
        ← Inventaire
      </Link>
    </p>
  );
}

export function ProductView({ email, detail }: { email: string; detail: ProductDetail }) {
  const router = useRouter();
  const drafts = useCostDrafts(() => router.refresh());
  const { lines, currency } = detail;
  const head = lines[0];

  if (detail.status !== "ok" || !head) {
    return (
      <ConsoleShell active="stock" email={email}>
        <Back />
        <SectionMessage tone="error">{detail.message ?? "Fiche sans variante lisible."}</SectionMessage>
      </ConsoleShell>
    );
  }

  const titleOf = new Map(lines.map((l) => [l.variantId, l.variant ?? "pièce"]));

  return (
    <ConsoleShell active="stock" email={email}>
      <Back />
      <Notices notices={detail.notices} />

      <Card className="flex flex-wrap items-center gap-4">
        <div className="scale-150 p-3">
          <Thumb src={head.image} alt="" />
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <h2 className={`${MONO} text-[1.125rem] leading-snug font-bold text-[#1e1640]`}>{head.title}</h2>
          <p className={`${MONO} text-[0.875rem] text-[#4a4566]`}>
            {categoryLabel(head.category)}
            {head.productType && <> · {head.productType}</>} ·{" "}
            {STATUS_LABEL[detail.productStatus] ?? detail.productStatus} · {head.ageDays} j{" "}
            {detail.productStatus === "DRAFT" ? "depuis sa création" : "en ligne"}
          </p>
          <p className={`${MONO} flex flex-wrap gap-x-4 text-[0.875rem] font-bold text-[#5b2fb8]`}>
            {detail.productStatus !== "DRAFT" && (
              <a
                href={`/products/${head.handle}`}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:underline"
              >
                voir sur le site ↗
              </a>
            )}
            {detail.adminBase && (
              <a
                href={`${detail.adminBase}/products/${head.productId}`}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:underline"
              >
                ouvrir dans Shopify ↗
              </a>
            )}
          </p>
        </div>
      </Card>

      <Panel title="COST.REG — Coût d'achat par variante" icon="🧾" state={{ status: "ok", data: lines }}>
        {(rows) => (
          <>
            <div className="overflow-x-auto">
              <table className={`${MONO} w-full border-collapse text-left text-[0.875rem]`}>
                <caption className="sr-only">Variantes de la pièce et leur coût d&apos;achat</caption>
                <thead>
                  <tr className="border-b-2 border-[#d6d2e6] text-[0.75rem] tracking-[0.08em] text-[#5b2fb8] uppercase">
                    <th scope="col" className="py-2 pr-3">
                      Variante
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
                      Coût actuel
                    </th>
                    <th scope="col" className="px-2 py-2 text-right">
                      Marge
                    </th>
                    {detail.costEntry && (
                      <th scope="col" className="py-2 pl-2 text-right">
                        Nouveau coût
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((l) => {
                    const margin = l.cost !== null && l.price !== null ? l.price - l.cost : null;
                    return (
                      <tr key={l.variantId} className="border-b border-[#ece9f5]">
                        <td className="py-2 pr-3 font-bold text-[#1e1640]">
                          {l.variant ?? "Pièce unique"}
                          {l.sku && <span className="block text-[0.75rem] font-normal text-[#6b6785]">{l.sku}</span>}
                        </td>
                        <td className="px-2 py-2">{l.size ?? <span style={{ color: BAD }}>?</span>}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{l.quantity ?? "?"}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{fmtMoney(l.price, currency, true)}</td>
                        <td className="px-2 py-2 text-right tabular-nums">
                          {l.cost === null ? (
                            <span style={{ color: BAD }}>inconnu</span>
                          ) : (
                            fmtMoney(l.cost, currency, true)
                          )}
                        </td>
                        <td className="px-2 py-2 text-right tabular-nums">
                          {margin === null ? (
                            <span className="text-[#9a95b3]">—</span>
                          ) : (
                            <span style={{ color: margin < 0 ? BAD : GOOD }}>{fmtMoney(margin, currency, true)}</span>
                          )}
                        </td>
                        {detail.costEntry && (
                          <td className="py-2 pl-2 text-right">
                            <CostField
                              target={{ variantId: l.variantId, productId: l.productId, current: l.cost }}
                              drafts={drafts}
                              label={`Nouveau coût d'achat : ${l.variant ?? l.title}`}
                              currency={currency}
                            />
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {detail.costEntry && <SaveBar drafts={drafts} />}
          </>
        )}
      </Panel>

      <Panel title="HISTORY.LOG — Historique des coûts" icon="🕓" state={{ status: "ok", data: detail.history }}>
        {(history) =>
          history.length === 0 ? (
            <p className={`${MONO} text-[0.9375rem] text-[#4a4566]`}>Aucun coût saisi pour cette pièce.</p>
          ) : (
            <ol className="divide-y divide-[#ece9f5]">
              {history.map((h, i) => {
                const latest = history.findIndex((x) => x.variantId === h.variantId) === i;
                return (
                  <li
                    key={h.id}
                    className={`${MONO} flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2 text-[0.875rem]`}
                  >
                    <span className="w-32 shrink-0 text-[#6b6785]">{fmtDateTime(h.recordedAt)}</span>
                    <b className={latest ? "text-[#1e1640]" : "text-[#9a95b3] line-through"}>
                      {fmtMoney(h.cents / 100, currency, true)}
                    </b>
                    {lines.length > 1 && (
                      <span className="text-[#4a4566]">{titleOf.get(h.variantId) ?? "variante supprimée"}</span>
                    )}
                    <Label className="!text-[0.75rem]">{REASON_LABEL[h.reason] ?? h.reason}</Label>
                    {h.note && <span className="text-[#4a4566]">« {h.note} »</span>}
                    <span className="ml-auto text-[0.75rem] text-[#9a95b3]">{h.recordedBy}</span>
                  </li>
                );
              })}
            </ol>
          )
        }
      </Panel>
    </ConsoleShell>
  );
}
