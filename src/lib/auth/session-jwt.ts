import { getToken, type JWT } from "next-auth/jwt";

/* ── Déchiffrement du cookie de session, à partir de l'en-tête brut ───────
 *
 * Partagé par `getShopifyToken()` (@/lib/shopify/session-token) et par la
 * garde d'accès admin, y compris dans `src/proxy.ts`, qui n'a ni
 * `headers()` ni `cookies()` : c'est pourquoi ce module prend l'en-tête
 * `cookie` en argument et n'importe rien de `next/headers`.
 *
 * Ce qu'il renvoie est le JWT complet, secrets compris (le
 * customerAccessToken Shopify en fait partie). Il ne doit donc JAMAIS être
 * renvoyé tel quel à un client : les appelants n'en extraient que ce dont
 * ils ont besoin.
 */

/* Auth.js dérive la clé de déchiffrement du JWT à partir du secret ET du
   nom du cookie, passé en `salt`. Ce nom change selon le protocole : le
   préfixe `__Secure-` n'existe qu'en HTTPS. Un salt qui ne correspond pas
   ne lève pas d'erreur — `getToken` renvoie simplement `null`. On essaie
   donc les deux, en commençant par celui de la production. */
const COOKIE_NAMES = [
  "__Secure-authjs.session-token",
  "authjs.session-token",
] as const;

export async function decodeSessionJwt(cookieHeader: string | null): Promise<JWT | null> {
  if (!cookieHeader) return null;

  for (const cookieName of COOKIE_NAMES) {
    /* Sauter les noms absents évite un déchiffrement inutile. Le `.0` couvre
       le cas fragmenté (JWT trop gros, découpé en `…session-token.0`, `.1`…),
       où le cookie non suffixé n'existe pas. */
    if (!cookieHeader.includes(`${cookieName}=`) && !cookieHeader.includes(`${cookieName}.0=`)) {
      continue;
    }

    /* `getToken` lit les cookies dans l'en-tête `cookie`, pas dans un jar :
       c'est ce qui lui permet aussi de recoller les fragments. */
    const token = await getToken({
      req: { headers: new Headers({ cookie: cookieHeader }) } as never,
      secret: process.env.AUTH_SECRET,
      salt: cookieName,
      secureCookie: cookieName.startsWith("__Secure-"),
      cookieName,
    }).catch(() => null);

    if (token) return token;
  }

  return null;
}
