import type { JWT } from "next-auth/jwt";

/* ── Qui a droit au tableau de bord CEO (/admin) ──────────────────────────
 *
 * Trois conditions, toutes nécessaires :
 *
 * 1. CONNEXION GOOGLE. La connexion e-mail / mot de passe passe par les
 *    comptes clients Shopify, qui ne vérifient pas la propriété de
 *    l'adresse : n'importe qui peut ouvrir un compte client au nom d'une
 *    adresse qui n'en a pas encore. Elle ne prouve donc rien sur l'identité,
 *    et ne donne jamais accès à l'admin.
 * 2. ADRESSE VÉRIFIÉE PAR GOOGLE (`email_verified`), retenue dans le JWT au
 *    moment de la connexion.
 * 3. ADRESSE DANS ADMIN_EMAILS (variable Vercel, adresses séparées par des
 *    virgules). Le dépôt est public : la liste n'a rien à faire dans le code.
 *    Absente ou vide, personne n'entre — une configuration incomplète ferme
 *    la porte, elle ne l'ouvre pas.
 *
 * Module sans dépendance serveur : il est appelé depuis `src/proxy.ts` comme
 * depuis les pages et les routes.
 */

function allowlist(): Set<string> {
  return new Set(
    (process.env.ADMIN_EMAILS ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter((e) => e.includes("@")),
  );
}

export function isAdminToken(token: JWT | null | undefined): boolean {
  if (!token) return false;
  if (token.authProvider !== "google") return false;
  if (token.emailVerified !== true) return false;
  const email = typeof token.email === "string" ? token.email.trim().toLowerCase() : "";
  if (!email) return false;
  return allowlist().has(email);
}
