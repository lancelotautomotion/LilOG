import "server-only";
import { buildTasks } from "@/lib/admin/tasks";
import { db } from "@/lib/db/client";
import { claimPendingEvents, finishEvents } from "@/lib/db/sync";

/* ══════════════════════════════════════════════════════════════
   Traitement d'un webhook, après la réponse à Shopify

   Relit le catalogue sans cache et aligne les tâches (Task Manager) :
   le même rapprochement que l'ouverture de la console, idempotent.
   Une rafale (modification en masse) est regroupée : on attend un
   instant, puis on prend en charge tous les événements en attente ;
   la lecture, faite après cette prise en charge, couvre chacun d'eux.
   ══════════════════════════════════════════════════════════════ */

const GATHER_MS = 2_000;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function processPendingEvents(): Promise<void> {
  try {
    const sql = await db();
    await pause(GATHER_MS);
    const ids = await claimPendingEvents(sql);
    if (ids.length === 0) return;
    let status: "done" | "failed" = "done";
    let detail: string | null = null;
    try {
      const { alerts } = await buildTasks(true);
      const critical = alerts.find((a) => a.level === "critical");
      if (critical) {
        status = "failed";
        detail = critical.title;
      }
    } catch (err) {
      console.error("[webhooks/sync]", err);
      status = "failed";
      detail = "Vérification des fiches interrompue";
    }
    await finishEvents(sql, ids, status, detail);
  } catch (err) {
    console.error("[webhooks/sync]", err);
  }
}
