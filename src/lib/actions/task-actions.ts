"use server";

import { adminEmail } from "@/lib/auth/admin-access";
import { db, dbConfigured } from "@/lib/db/client";
import { createManualTask, setTaskStatus } from "@/lib/db/tasks";
import { validateManualTask, type TaskStatus } from "@/lib/ops/tasks";

/* ══════════════════════════════════════════════════════════════
   Tâches : création d'une tâche manuelle, changement d'état

   Endpoints HTTP publics comme toute Server Action : session admin
   relue et entrées revalidées à chaque appel. Une tâche automatique ne
   peut qu'être ignorée ou reprise (elle se ferme quand la donnée est
   corrigée) : la base le garantit aussi.
   ══════════════════════════════════════════════════════════════ */

export type TaskActionResult = { ok: true } | { ok: false; error: string };

const STATUSES: readonly TaskStatus[] = ["open", "done", "dismissed"];

export async function addTask(input: unknown): Promise<TaskActionResult> {
  const email = await adminEmail();
  if (!email) return { ok: false, error: "Accès refusé." };
  if (!dbConfigured()) return { ok: false, error: "Base interne non configurée : tâche non enregistrée." };
  const checked = validateManualTask(input);
  if ("error" in checked) return { ok: false, error: checked.error };
  try {
    await createManualTask(await db(), checked.task, email);
    return { ok: true };
  } catch (err) {
    console.error("[task-actions/add]", err);
    return { ok: false, error: "La base interne n'a pas pu enregistrer la tâche, réessayer." };
  }
}

export async function changeTaskStatus(id: unknown, status: unknown): Promise<TaskActionResult> {
  const email = await adminEmail();
  if (!email) return { ok: false, error: "Accès refusé." };
  if (!dbConfigured()) return { ok: false, error: "Base interne non configurée." };
  if (typeof id !== "string" || !/^\d{1,18}$/.test(id)) return { ok: false, error: "Tâche inconnue." };
  if (!STATUSES.includes(status as TaskStatus)) return { ok: false, error: "État inconnu." };
  try {
    const changed = await setTaskStatus(await db(), id, status as TaskStatus, email);
    return changed ? { ok: true } : { ok: false, error: "Tâche introuvable ou déjà dans cet état." };
  } catch (err) {
    console.error("[task-actions/status]", err);
    return { ok: false, error: "La base interne n'a pas pu enregistrer, réessayer." };
  }
}
