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

/**
 * État d'accès et adresse de l'admin, pour l'en-tête des pages. Seule
 * l'adresse sort du JWT (bulle d'aide du bouton de déconnexion) : rien
 * d'autre ne doit quitter le serveur.
 */
export async function adminPageContext(): Promise<{ state: AdminState; email: string }> {
  const token = await decodeSessionJwt((await headers()).get("cookie"));
  if (!token) return { state: "anonymous", email: "" };
  if (!isAdminToken(token)) return { state: "forbidden", email: "" };
  return { state: "admin", email: typeof token.email === "string" ? token.email : "" };
}

/**
 * Pour les Server Actions de la console : l'adresse de l'admin si la
 * session en cours y donne droit, sinon null. Une Server Action est un
 * endpoint public ; elle appelle ceci avant toute lecture ou écriture.
 */
export async function adminEmail(): Promise<string | null> {
  const { state, email } = await adminPageContext();
  return state === "admin" && email ? email : null;
}
