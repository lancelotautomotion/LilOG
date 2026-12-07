import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { luaScript, pairs, pipeline, redis, storeConfigured } from "@/lib/dashboard/redis";
import { CHANNELS, isChannel, type Channel } from "@/lib/dashboard/sources";
import type { Period } from "@/lib/dashboard/periods";

/* ══════════════════════════════════════════════════════════════
   TRAFFIC_STORE.DB — mesure d'audience first-party, dans Redis

   Ce qui est gardé, et pour combien de temps :

   • Des COMPTEURS PAR JOUR (heure de Paris) : sessions, pages vues,
     sessions ayant vu une fiche / ajouté au panier / démarré le
     paiement, par canal d'acquisition, et à l'heure près pour les
     comparaisons « à la même heure ». 13 mois (395 jours), puis effacés.
   • Des CLASSEMENTS PAR JOUR : vues et ajouts au panier par fiche
     (handle), sessions par source détaillée. 13 mois.
   • Une SESSION en cours : canal d'arrivée et étapes franchies,
     30 minutes après la dernière activité, puis effacée.
   • Le DIRECT : page courante, pays et canal des sessions actives,
     5 minutes.

   Ce qui ne l'est jamais : adresse IP, user-agent, cookie,
   identifiant persistant. La session est reconnue par une empreinte
   (IP + navigateur + un sel tiré au hasard chaque jour, jeté au bout
   de 48 h) : impossible de suivre quelqu'un d'un jour à l'autre, ni
   de remonter à une personne. Aucun stockage côté navigateur.

   Tout l'événement s'écrit en un seul script Lua, donc un seul
   aller-retour HTTP vers Redis et aucune course entre deux onglets.
   ══════════════════════════════════════════════════════════════ */

export const LIVE_WINDOW_MS = 5 * 60 * 1000;
const SESSION_TTL_S = 30 * 60;
const DAY_TTL_S = 395 * 24 * 60 * 60; // 13 mois, durée annoncée dans /cookies
const SALT_TTL_S = 48 * 60 * 60;

export const EVENTS = ["pv", "hb", "vi", "atc", "vc", "bc"] as const;
export type TrafficEvent = (typeof EVENTS)[number];

/** Étapes de l'entonnoir, comptées une fois par session. */
export const STAGES = ["product", "cart", "checkout"] as const;
export type Stage = (typeof STAGES)[number];

const K = {
  session: (sid: string) => `a:s:${sid}`,
  day: (d: string) => `a:d:${d}`,
  live: "a:live",
  liveInfo: "a:live:i",
  views: (d: string) => `a:pv:${d}`,
  adds: (d: string) => `a:pa:${d}`,
  sourceSessions: (d: string) => `a:sd:${d}`,
  sourceCheckouts: (d: string) => `a:sdc:${d}`,
  salt: (d: string) => `a:salt:${d}`,
  errors: "a:err",
  vitals: (metric: string, group: string) => `a:wv:${metric}:${group}`,
};

/* KEYS : 1 session · 2 jour · 3 direct · 4 direct (infos) · 5 vues fiche ·
          6 ajouts panier · 7 sessions par source · 8 paiements par source
   ARGV : 1 événement · 2 maintenant (ms) · 3 empreinte · 4 canal · 5 détail ·
          6 pays · 7 chemin · 8 heure « HH » · 9 valeur (centimes) ·
          10 durée de vie des clés du jour · 11… handles produits */
const EVENT_SCRIPT = `
local ev = ARGV[1]
local now = tonumber(ARGV[2])
local sid = ARGV[3]
local hr = ARGV[8]
local fresh = redis.call('EXISTS', KEYS[1]) == 0
if fresh then
  if ev == 'hb' then return {-1, '', ''} end
  redis.call('HSET', KEYS[1], 'ch', ARGV[4], 'dt', ARGV[5])
  redis.call('HINCRBY', KEYS[2], 'ses', 1)
  redis.call('HINCRBY', KEYS[2], 'ses@' .. hr, 1)
  redis.call('HINCRBY', KEYS[2], 'src:' .. ARGV[4] .. ':ses', 1)
  redis.call('ZINCRBY', KEYS[7], 1, ARGV[4] .. '|' .. ARGV[5])
end
local ch = redis.call('HGET', KEYS[1], 'ch') or ARGV[4]
local dt = redis.call('HGET', KEYS[1], 'dt') or ARGV[5]
redis.call('EXPIRE', KEYS[1], ${SESSION_TTL_S})
local function stage(name)
  if redis.call('HSETNX', KEYS[1], 'f:' .. name, 1) == 1 then
    redis.call('HINCRBY', KEYS[2], name, 1)
    redis.call('HINCRBY', KEYS[2], name .. '@' .. hr, 1)
    redis.call('HINCRBY', KEYS[2], 'src:' .. ch .. ':' .. name, 1)
    return true
  end
  return false
end
local val = tonumber(ARGV[9]) or 0
if ev == 'pv' then
  redis.call('HINCRBY', KEYS[2], 'pv', 1)
  redis.call('HINCRBY', KEYS[2], 'pv@' .. hr, 1)
elseif ev == 'vi' then
  redis.call('HINCRBY', KEYS[2], 'vi', 1)
  stage('product')
  for i = 11, #ARGV do redis.call('ZINCRBY', KEYS[5], 1, ARGV[i]) end
elseif ev == 'atc' then
  redis.call('HINCRBY', KEYS[2], 'atc', 1)
  redis.call('HINCRBY', KEYS[2], 'atcv', val)
  stage('cart')
  for i = 11, #ARGV do redis.call('ZINCRBY', KEYS[6], 1, ARGV[i]) end
elseif ev == 'vc' then
  redis.call('HINCRBY', KEYS[2], 'vc', 1)
elseif ev == 'bc' then
  redis.call('HINCRBY', KEYS[2], 'bc', 1)
  redis.call('HINCRBY', KEYS[2], 'bcv', val)
  if stage('checkout') then redis.call('ZINCRBY', KEYS[8], 1, ch .. '|' .. dt) end
end
redis.call('ZADD', KEYS[3], now, sid)
redis.call('HSET', KEYS[4], sid, ARGV[7] .. '\\t' .. ARGV[6] .. '\\t' .. ch)
local stale = redis.call('ZRANGEBYSCORE', KEYS[3], '-inf', now - ${LIVE_WINDOW_MS}, 'LIMIT', 0, 200)
if #stale > 0 then
  redis.call('ZREM', KEYS[3], unpack(stale))
  redis.call('HDEL', KEYS[4], unpack(stale))
end
local ttl = tonumber(ARGV[10])
for i = 2, 8 do
  if i ~= 3 and i ~= 4 then redis.call('EXPIRE', KEYS[i], ttl) end
end
return {fresh and 1 or 0, ch, dt}
`;

const runEvent = luaScript(EVENT_SCRIPT);

/* ── Sel du jour ──────────────────────────────────────────────────────── */

let saltCache: { day: string; salt: string } | null = null;

async function dailySalt(day: string): Promise<string> {
  if (saltCache?.day === day) return saltCache.salt;
  /* SET NX : la première instance qui passe tire le sel, les suivantes
     relisent le même. Il expire seul au bout de 48 h. */
  const [, current] = await pipeline([
    ["SET", K.salt(day), randomBytes(16).toString("base64url"), "NX", "EX", SALT_TTL_S],
    ["GET", K.salt(day)],
  ]);
  if (typeof current !== "string") throw new Error("Redis: sel du jour illisible");
  saltCache = { day, salt: current };
  return current;
}

/** Empreinte de session : non réversible, et différente chaque jour pour la même personne. */
export async function sessionFingerprint(day: string, ip: string, userAgent: string): Promise<string> {
  const salt = await dailySalt(day);
  return createHash("sha256").update(`${salt}|${ip}|${userAgent}`).digest("base64url").slice(0, 22);
}

/* ── Écriture ─────────────────────────────────────────────────────────── */

export interface EventInput {
  event: TrafficEvent;
  now: number;
  day: string;
  hour: number;
  sid: string;
  channel: Channel;
  detail: string;
  country: string;
  path: string;
  /** Valeur en centimes (ajout au panier, paiement). */
  valueCents: number;
  handles: string[];
}

export interface EventResult {
  ignored: boolean;
  newSession: boolean;
  channel: Channel;
  detail: string;
}

export async function recordEvent(e: EventInput): Promise<EventResult> {
  const keys = [
    K.session(e.sid),
    K.day(e.day),
    K.live,
    K.liveInfo,
    K.views(e.day),
    K.adds(e.day),
    K.sourceSessions(e.day),
    K.sourceCheckouts(e.day),
  ];
  const args = [
    e.event,
    e.now,
    e.sid,
    e.channel,
    e.detail,
    e.country,
    e.path,
    String(e.hour).padStart(2, "0"),
    Math.round(e.valueCents),
    DAY_TTL_S,
    ...e.handles,
  ];
  const [flag, ch, dt] = await runEvent<[number, string, string]>(keys, args);
  return {
    ignored: flag === -1,
    newSession: flag === 1,
    channel: isChannel(ch) ? ch : e.channel,
    detail: dt || e.detail,
  };
}

/* ── Web vitals : fenêtre glissante des 300 dernières mesures ─────────── */

export const VITAL_METRICS = ["LCP", "INP", "CLS", "TTFB"] as const;
export type VitalMetric = (typeof VITAL_METRICS)[number];
export const PAGE_GROUPS = ["home", "product", "listing", "cart", "other"] as const;
export type PageGroup = (typeof PAGE_GROUPS)[number];
const VITALS_KEPT = 300;

export function pageGroup(path: string): PageGroup {
  if (path === "/") return "home";
  if (path.startsWith("/products/")) return "product";
  if (path === "/cart") return "cart";
  if (/^\/(catalogue|category|search|selection)(\/|$)/.test(path)) return "listing";
  return "other";
}

export async function recordVitals(group: PageGroup, metrics: [VitalMetric, number][]): Promise<void> {
  const cmds = metrics.flatMap(([m, v]) => [
    ["LPUSH", K.vitals(m, group), String(v)],
    ["LTRIM", K.vitals(m, group), 0, VITALS_KEPT - 1],
  ]);
  await pipeline(cmds);
}

/* ── Journal d'erreurs (50 dernières) ─────────────────────────────────── */

export type ErrorKind = "cart" | "checkout" | "shopify";

export interface LoggedError {
  t: number;
  kind: ErrorKind;
  message: string;
}

/** Ne lève jamais : un journal d'erreurs qui casse ce qu'il observe serait pire que pas de journal. */
export async function recordError(kind: ErrorKind, message: string): Promise<void> {
  if (!storeConfigured()) return;
  const entry: LoggedError = { t: Date.now(), kind, message: message.slice(0, 300) };
  await pipeline([
    ["LPUSH", K.errors, JSON.stringify(entry)],
    ["LTRIM", K.errors, 0, 49],
  ]).catch(() => {});
}

/* ── Lecture (tableau de bord) ────────────────────────────────────────── */

export type DayCounters = Record<string, number>;

export interface TrafficData {
  /** Compteurs bruts par jour, période courante puis précédente. */
  days: Map<string, DayCounters>;
  /** Vues par fiche sur la période courante. */
  views: Map<string, number>;
  /** Ajouts au panier par fiche sur la période courante. */
  adds: Map<string, number>;
  /** Sessions et départs en paiement par source détaillée, période courante. */
  sourceDetails: { channel: Channel | null; detail: string; sessions: number; checkouts: number }[];
}

function toCounters(flat: unknown): DayCounters {
  const out: DayCounters = {};
  for (const [k, v] of pairs(flat)) out[k] = Number(v) || 0;
  return out;
}

function toScores(flat: unknown): Map<string, number> {
  const out = new Map<string, number>();
  for (const [k, v] of pairs(flat)) out.set(k, Number(v) || 0);
  return out;
}

export async function readTraffic(period: Period): Promise<TrafficData> {
  const allDays = [...new Set([...period.prevDays, ...period.days])];
  const cur = period.days;
  const union = (key: (d: string) => string) => ["ZUNION", cur.length, ...cur.map(key), "WITHSCORES"];

  const replies = await pipeline(
    [
      ...allDays.map((d) => ["HGETALL", K.day(d)]),
      union(K.views),
      union(K.adds),
      union(K.sourceSessions),
      union(K.sourceCheckouts),
    ],
    8_000,
  );

  const failed = replies.find((r) => r instanceof Error);
  if (failed) throw failed as Error;

  const days = new Map<string, DayCounters>();
  allDays.forEach((d, i) => days.set(d, toCounters(replies[i])));
  const n = allDays.length;
  const sessionsBySource = toScores(replies[n + 2]);
  const checkoutsBySource = toScores(replies[n + 3]);

  /* Membre « canal|détail » : le détail seul (« google ») ne dirait pas
     s'il s'agit de recherche naturelle ou de publicité. */
  const sourceDetails = [...sessionsBySource.entries()]
    .map(([member, sessions]) => {
      const [channel, ...rest] = member.split("|");
      return {
        channel: isChannel(channel) ? channel : null,
        detail: rest.join("|") || member,
        sessions,
        checkouts: checkoutsBySource.get(member) ?? 0,
      };
    })
    .sort((a, b) => b.sessions - a.sessions)
    .slice(0, 25);

  return { days, views: toScores(replies[n]), adds: toScores(replies[n + 1]), sourceDetails };
}

export interface LiveSnapshot {
  active: number;
  pages: { path: string; count: number }[];
  countries: { code: string; count: number }[];
  channels: { channel: Channel; count: number }[];
}

function tally<T extends string>(values: T[], limit: number) {
  const m = new Map<T, number>();
  for (const v of values) m.set(v, (m.get(v) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit);
}

export async function readLive(now = Date.now()): Promise<LiveSnapshot> {
  const sids = await redis<string[]>(["ZRANGEBYSCORE", K.live, now - LIVE_WINDOW_MS, "+inf", "LIMIT", 0, 500]);
  if (!sids?.length) return { active: 0, pages: [], countries: [], channels: [] };
  const infos = await redis<(string | null)[]>(["HMGET", K.liveInfo, ...sids]);
  const rows = (infos ?? [])
    .filter((s): s is string => typeof s === "string")
    .map((s) => {
      const [path = "/", country = "--", channel = "direct"] = s.split("\t");
      return { path, country, channel: isChannel(channel) ? channel : ("direct" as Channel) };
    });
  return {
    active: sids.length,
    pages: tally(rows.map((r) => r.path), 8).map(([path, count]) => ({ path, count })),
    countries: tally(rows.map((r) => r.country), 6).map(([code, count]) => ({ code, count })),
    channels: tally(rows.map((r) => r.channel), CHANNELS.length).map(([channel, count]) => ({ channel, count })),
  };
}

export interface VitalSummary {
  metric: VitalMetric;
  group: PageGroup;
  p75: number | null;
  samples: number;
}

function p75(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.75) - 1)];
}

export async function readVitals(): Promise<VitalSummary[]> {
  const combos = VITAL_METRICS.flatMap((metric) => PAGE_GROUPS.map((group) => ({ metric, group })));
  const replies = await pipeline(combos.map(({ metric, group }) => ["LRANGE", K.vitals(metric, group), 0, -1]));
  return combos.map(({ metric, group }, i) => {
    const raw = replies[i];
    const values = Array.isArray(raw) ? raw.map(Number).filter((v) => Number.isFinite(v)) : [];
    return { metric, group, p75: p75(values), samples: values.length };
  });
}

export async function readErrors(): Promise<LoggedError[]> {
  const raw = await redis<string[]>(["LRANGE", K.errors, 0, 29]);
  return (raw ?? []).flatMap((s) => {
    try {
      const e = JSON.parse(s) as LoggedError;
      return typeof e.t === "number" && typeof e.message === "string" ? [e] : [];
    } catch {
      return [];
    }
  });
}

/** Temps de réponse de Redis, pour le panneau de santé. */
export async function pingStore(): Promise<number> {
  const t0 = performance.now();
  await redis(["PING"]);
  return Math.round(performance.now() - t0);
}
