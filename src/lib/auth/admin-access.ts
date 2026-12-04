import "server-only";
import { headers } from "next/headers";
import { decodeSessionJwt } from "@/lib/auth/session-jwt";
import { isAdminToken } from "@/lib/auth/admin-policy";

/* ── Garde d'accès admin, côté pages et routes ────────────────────────────
 *
 * `src/proxy.ts` filtre déjà /admin et /api/admin. Cette garde est la
 * seconde barrière, et la seule qui compte si le proxy venait à ne pas
 * s'appliquer (matcher modifié, route déplacée) : chaque page et chaque
 * route de l'admin l'appelle elle-même, sans se fier au chemin par lequel
 * la requête est arrivée.
 */

export type AdminState = "admin" | "anonymous" | "forbidden";

export async function adminState(): Promise<AdminState> {
  const token = await decodeSessionJwt((await headers()).get("cookie"));
  if (!token) return "anonymous";
  return isAdminToken(token) ? "admin" : "forbidden";
}

export async function isAdmin(): Promise<boolean> {
  return (await adminState()) === "admin";
}
