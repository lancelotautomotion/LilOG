"use client";

import { useState, useTransition } from "react";
import { MONO } from "@/components/y2k/kit";
import { PlasticButton } from "@/components/admin/ui";
import { connectWebhooks, type WebhookActionResult } from "@/lib/actions/webhook-actions";

/** Bouton « Brancher les webhooks » : crée les abonnements manquants, sans doublon. */
export function WebhookConnect() {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<WebhookActionResult | null>(null);
  return (
    <div className={`${MONO} mt-1.5 flex flex-wrap items-center gap-2 text-[0.8125rem]`}>
      <PlasticButton disabled={pending} onClick={() => start(async () => setResult(await connectWebhooks()))}>
        {pending ? "Branchement…" : "🔌 Brancher les webhooks"}
      </PlasticButton>
      {result && !result.ok && (
        <span role="alert" className="text-[#a1123d]">
          {result.error}
        </span>
      )}
      {result?.ok && (
        <span role="status" className="text-[#1e1640]">
          {result.report.created.length > 0 && <>{result.report.created.length} créé(s). </>}
          {result.report.existing.length > 0 && <>{result.report.existing.length} déjà en place. </>}
          {result.report.failed.length > 0 ? (
            <span className="text-[#a1123d]">
              {result.report.failed.length} en échec :{" "}
              {result.report.failed.map((f) => `${f.topic} (${f.error})`).join(" ; ")}
            </span>
          ) : (
            <>Modifie une fiche dans Shopify puis clique sur Actualiser pour vérifier.</>
          )}
        </span>
      )}
    </div>
  );
}
