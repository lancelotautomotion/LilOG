import "server-only";
import { createHash } from "node:crypto";

/* ══════════════════════════════════════════════════════════════
   REDIS.DLL — client REST Upstash, sans dépendance

   La mesure first-party (visiteurs en direct, entonnoir, sources)
   doit être persistée quelque part, et le site n'avait aucune base.
   Upstash Redis s'ajoute en deux clics depuis Vercel (Storage →
   Marketplace) et se parle en HTTPS : pas de connexion TCP à garder
   ouverte depuis une fonction serverless, pas de paquet npm.

   Variables (posées automatiquement par l'intégration Vercel) :
     · KV_REST_API_URL / KV_REST_API_TOKEN
     · ou UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN
   Le jeton donne lecture ET écriture sur toute la base : il ne vit
   que dans Vercel, et `server-only` interdit d'importer ce module
   côté client.

   Sans ces variables, `storeConfigured()` vaut false : le traceur
   n'est pas injecté dans les pages et le tableau de bord affiche les
   sections concernées comme « source non configurée ».
   ══════════════════════════════════════════════════════════════ */

const URL_ = (process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || "").replace(/\/+$/, "");
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || "";

export function storeConfigured(): boolean {
  return /^https?:\/\//.test(URL_) && TOKEN.length > 0;
}

export type RedisArg = string | number;
type Reply = { result?: unknown; error?: string };

const DEFAULT_TIMEOUT_MS = 3_000;

async function post(path: string, body: unknown, timeoutMs: number): Promise<unknown> {
  if (!storeConfigured()) throw new Error("Stockage analytique non configuré");
  const res = await fetch(`${URL_}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  /* Upstash répond 400 avec { error } pour une commande refusée (dont
     NOSCRIPT) : on lit le corps avant de juger le statut. */
  const json = (await res.json().catch(() => null)) as Reply | Reply[] | null;
  if (json === null) throw new Error(`Redis REST: réponse illisible (${res.status})`);
  if (!Array.isArray(json) && json.error) throw new Error(`Redis: ${json.error}`);
  if (!res.ok) throw new Error(`Redis REST: ${res.status}`);
  return json;
}

/** Une commande. */
export async function redis<T = unknown>(cmd: RedisArg[], timeoutMs = DEFAULT_TIMEOUT_MS): Promise<T> {
  const reply = (await post("", cmd, timeoutMs)) as Reply;
  return reply.result as T;
}

/**
 * Plusieurs commandes en un seul aller-retour. Chaque réponse est le
 * résultat, ou une Error si cette commande-là a échoué : un échec isolé ne
 * fait pas tomber les autres.
 */
export async function pipeline(cmds: RedisArg[][], timeoutMs = DEFAULT_TIMEOUT_MS): Promise<unknown[]> {
  if (cmds.length === 0) return [];
  const replies = (await post("/pipeline", cmds, timeoutMs)) as Reply[];
  return replies.map((r) => (r.error ? new Error(r.error) : r.result));
}

/**
 * Exécute un script Lua par son empreinte (EVALSHA), et ne renvoie le
 * texte complet (EVAL) que la première fois, quand Redis ne le connaît pas
 * encore. Le script s'exécute de façon atomique, en un seul aller-retour.
 */
export function luaScript(source: string) {
  const sha = createHash("sha1").update(source).digest("hex");
  return async function run<T = unknown>(keys: string[], args: RedisArg[]): Promise<T> {
    try {
      return await redis<T>(["EVALSHA", sha, keys.length, ...keys, ...args]);
    } catch (err) {
      if (!(err instanceof Error) || !err.message.includes("NOSCRIPT")) throw err;
      return redis<T>(["EVAL", source, keys.length, ...keys, ...args]);
    }
  };
}

/** Redis renvoie les tables (HGETALL, ZRANGE … WITHSCORES) à plat : clé, valeur, clé, valeur. */
export function pairs(flat: unknown): [string, string][] {
  if (!Array.isArray(flat)) return [];
  const out: [string, string][] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) out.push([String(flat[i]), String(flat[i + 1])]);
  return out;
}
