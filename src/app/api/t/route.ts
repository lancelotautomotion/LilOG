/* ══════════════════════════════════════════════════════════════
   POST /api/t — réception des événements de mesure first-party

   Envoyés par `navigator.sendBeacon` (voir @/lib/analytics et
   @/components/first-party-tracker), en text/plain pour éviter tout
   pré-vol CORS. La route répond toujours 204, même à une requête
   rejetée : un traceur ne doit ni casser la page, ni renseigner
   quiconque sur ses règles de filtrage.

   Ce qui est rejeté sans un mot : robots, requêtes venues d'un autre
   site, rafales d'une même IP, corps trop gros ou mal formés.

   Ce qui n'est jamais stocké : l'IP et le user-agent. Ils ne servent
   qu'à calculer l'empreinte de session, salée et jetable (voir
   @/lib/dashboard/traffic-store).
   ══════════════════════════════════════════════════════════════ */

import { after } from "next/server";
import { cookies } from "next/headers";
import { storeConfigured } from "@/lib/dashboard/redis";
import { classifySource, cleanToken } from "@/lib/dashboard/sources";
import { dayKey, hourOf } from "@/lib/dashboard/periods";
import {
  EVENTS,
  VITAL_METRICS,
  pageGroup,
  recordEvent,
  recordVitals,
  sessionFingerprint,
  type TrafficEvent,
  type VitalMetric,
} from "@/lib/dashboard/traffic-store";
import { clientIp, rateLimited } from "@/lib/rate-limit";
import { CART_COOKIE, setCartSourceAttribute } from "@/lib/shopify/cart";
import { SITE_URL } from "@/lib/site";

export const dynamic = "force-dynamic";

const MAX_BODY = 2048;
/* 30 événements par minute et par IP en moyenne : large pour une
   visiteuse (une page vue + quelques clics + un battement par minute),
   étroit pour un script qui gonflerait les chiffres. Une IP partagée
   (4G, wifi d'école) peut le dépasser : on perd alors un peu de mesure,
   jamais de fonctionnalité. */
const MAX_PER_WINDOW = 300;

const BOT_RE =
  /bot|crawl|spider|slurp|facebookexternalhit|headless|lighthouse|pagespeed|preview|monitor|python|curl|wget|httpclient|axios|node-fetch|go-http|java\//i;
const PATH_RE = /^\/[\w\-./%~@]*$/;
const HOST_RE = /^[a-z0-9.-]{1,100}$/i;
const HANDLE_RE = /^[\p{Ll}\p{N}][\p{Ll}\p{N}-]{0,199}$/u;
const CLICK_IDS = new Set(["gclid", "gbraid", "wbraid", "fbclid", "ttclid", "msclkid"]);

const OWN_HOSTS = [new URL(SITE_URL).hostname.replace(/^www\./, "")];

const noContent = () => new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });

type Body = {
  e?: unknown;
  p?: unknown;
  r?: unknown;
  us?: unknown;
  um?: unknown;
  uc?: unknown;
  k?: unknown;
  c?: unknown;
  h?: unknown;
  v?: unknown;
  m?: unknown;
};

function str(value: unknown, max: number): string | undefined {
  return typeof value === "string" && value.length > 0 && value.length <= max ? value : undefined;
}

export async function POST(request: Request) {
  if (!storeConfigured()) return noContent();

  const headers = request.headers;
  const ua = headers.get("user-agent") ?? "";
  if (!ua || BOT_RE.test(ua)) return noContent();
  /* sendBeacon depuis le site : même origine. Un en-tête absent (vieux
     navigateur) est toléré, un autre site ne l'est pas. */
  const site = headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return noContent();

  const ip = clientIp(headers);
  if (rateLimited(`t:${ip}`, MAX_PER_WINDOW)) return noContent();

  const raw = await request.text().catch(() => "");
  if (!raw || raw.length > MAX_BODY) return noContent();
  let body: Body;
  try {
    body = JSON.parse(raw) as Body;
  } catch {
    return noContent();
  }
  if (!body || typeof body !== "object") return noContent();

  const path = str(body.p, 200);
  if (!path || !PATH_RE.test(path) || path.startsWith("/admin")) return noContent();

  try {
    /* ── Web vitals : indépendants de la session ── */
    if (body.e === "wv") {
      if (!Array.isArray(body.m)) return noContent();
      const metrics = body.m
        .slice(0, VITAL_METRICS.length)
        .filter(
          (x): x is [VitalMetric, number] =>
            Array.isArray(x) &&
            (VITAL_METRICS as readonly string[]).includes(x[0]) &&
            typeof x[1] === "number" &&
            Number.isFinite(x[1]) &&
            x[1] >= 0 &&
            x[1] <= 600_000,
        )
        .map(([m, v]) => [m, Math.round(v * (m === "CLS" ? 1000 : 1)) / (m === "CLS" ? 1000 : 1)] as [VitalMetric, number]);
      if (metrics.length) await recordVitals(pageGroup(path), metrics);
      return noContent();
    }

    if (typeof body.e !== "string" || !(EVENTS as readonly string[]).includes(body.e)) return noContent();
    const event = body.e as TrafficEvent;

    const handles = Array.isArray(body.h)
      ? body.h.filter((h): h is string => typeof h === "string" && HANDLE_RE.test(h)).slice(0, 20)
      : [];
    const value = typeof body.v === "number" && Number.isFinite(body.v) && body.v >= 0 && body.v <= 1_000_000 ? body.v : 0;

    const ref = str(body.r, 100);
    const click = str(body.k, 10);
    const { channel, detail } = classifySource(
      {
        ref: ref && HOST_RE.test(ref) ? ref : undefined,
        utmSource: str(body.us, 100),
        utmMedium: str(body.um, 100),
        utmCampaign: str(body.uc, 100),
        clickId: click && CLICK_IDS.has(click) ? click : undefined,
      },
      ua,
      OWN_HOSTS,
    );

    const now = Date.now();
    const day = dayKey(now);
    const country = headers.get("x-vercel-ip-country") ?? "";

    const result = await recordEvent({
      event,
      now,
      day,
      hour: hourOf(now),
      sid: await sessionFingerprint(day, ip, ua),
      channel,
      detail: cleanToken(detail) || "direct",
      country: /^[A-Z]{2}$/.test(country) ? country : "--",
      path,
      valueCents: Math.round(value * 100),
      handles,
    });

    /* Attribution du chiffre d'affaires : uniquement si la visiteuse a
       accepté la mesure d'audience. Relier une source à une commande
       nominative dépasse la statistique anonyme, qui seule se passe de
       consentement. Le panier est lu dans son cookie httpOnly, que le
       navigateur joint à la balise : rien ne vient du corps de requête. */
    if (event === "bc" && body.c === 1 && !result.ignored) {
      const source = `${result.channel}:${result.detail}`.slice(0, 80);
      after(async () => {
        const cartId = (await cookies()).get(CART_COOKIE)?.value;
        if (!cartId || !cartId.startsWith("gid://shopify/Cart/")) return;
        await setCartSourceAttribute(cartId, source).catch((err) =>
          console.error("[t] attribution du panier impossible:", err instanceof Error ? err.message : err),
        );
      });
    }
  } catch (err) {
    console.error("[t] événement non enregistré:", err instanceof Error ? err.message : err);
  }

  return noContent();
}
