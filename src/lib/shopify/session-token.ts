import "server-only";
import { headers } from "next/headers";
import { decodeSessionJwt } from "@/lib/auth/session-jwt";

/* ── Lecture serveur du customerAccessToken Shopify ────────────────────────
 *
 * Le token ne transite plus par l'objet Session : le callback `session` de
 * `@/auth` n'expose qu'un booléen, parce que tout ce qu'on y pose est servi
 * en clair au navigateur par GET /api/auth/session. Il reste dans le JWT,
 * c'est-à-dire dans le cookie de session — httpOnly, chiffré, illisible
 * côté client — et c'est ce module qui l'en ressort.
 *
 * `server-only` fait échouer le build si un composant client importe ce
 * fichier par mégarde : c'est le garde-fou qui manquait quand le token
 * circulait en prop de composant.
 */

/**
 * Le customerAccessToken Shopify de la session en cours, ou `null` si la
 * visiteuse n'est pas connectée / n'a pas de compte Shopify relié.
 */
export async function getShopifyToken(): Promise<string | null> {
  /* L'en-tête brut plutôt que `cookies()` : voir `decodeSessionJwt`, qui
     recolle aussi le cookie quand Auth.js l'a fragmenté. */
  const token = await decodeSessionJwt((await headers()).get("cookie"));
  return token?.shopifyToken ?? null;
}
