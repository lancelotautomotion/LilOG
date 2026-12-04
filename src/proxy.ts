import { NextResponse, type NextRequest } from "next/server";
import { decodeSessionJwt } from "@/lib/auth/session-jwt";
import { isAdminToken } from "@/lib/auth/admin-policy";

/* ══════════════════════════════════════════════════════════════
   PROXY.SYS — première barrière devant le tableau de bord CEO

   Ne s'applique qu'à /admin et /api/admin (voir `matcher`) : le
   reste du site ne passe pas par ici et garde son rendu statique.

   • /api/admin/* : 404 pour quiconque n'est pas admin. Pas de 401
     ni de 403 : rien ne doit confirmer que ces routes existent.
   • /admin : une visiteuse non connectée voit l'écran de connexion
     (rendu par la page elle-même) ; une session connectée mais non
     autorisée reçoit un 404.

   Chaque page et chaque route revérifie de son côté
   (@/lib/auth/admin-access) : ce proxy est un filtre en amont, pas
   la seule serrure.
   ══════════════════════════════════════════════════════════════ */

function notFound() {
  return new NextResponse("Not Found", {
    status: 404,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export async function proxy(request: NextRequest) {
  const token = await decodeSessionJwt(request.headers.get("cookie"));
  const admin = isAdminToken(token);
  const isApi = request.nextUrl.pathname.startsWith("/api/admin");

  if (isApi) return admin ? NextResponse.next() : notFound();
  if (token && !admin) return notFound();

  const res = NextResponse.next();
  /* Données de pilotage : jamais en cache partagé, jamais indexées. */
  res.headers.set("Cache-Control", "private, no-store");
  res.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
  return res;
}

export const config = {
  matcher: ["/admin", "/admin/:path*", "/api/admin/:path*"],
};
