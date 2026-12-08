import { RANGE_KEYS, addDays, dayKey, isDay, type RangeKey } from "@/lib/dashboard/periods";

/* Période demandée dans l'adresse d'une page de la console
   (`?range=30d`, `?range=custom&from=…&to=…`), validée. Module sans
   dépendance serveur : lu par les pages comme par les composants. */

export interface RangeQuery {
  key: RangeKey;
  from?: string;
  to?: string;
}

type Params = Record<string, string | string[] | undefined>;

export function parseRangeQuery(sp: Params, fallback: RangeKey = "7d"): RangeQuery {
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const key = one(sp.range);
  const from = one(sp.from);
  const to = one(sp.to);
  if (key === "custom" && isDay(from) && isDay(to)) return { key: "custom", from, to };
  if ((RANGE_KEYS as readonly string[]).includes(key ?? "") && key !== "custom") return { key: key as RangeKey };
  return { key: fallback };
}

export function rangeToQuery(r: RangeQuery): string {
  const q = new URLSearchParams({ range: r.key });
  if (r.key === "custom" && r.from && r.to) {
    q.set("from", r.from);
    q.set("to", r.to);
  }
  return q.toString();
}

/** Date du jour à Paris et début par défaut d'une plage personnalisée (14 jours). */
export function consoleDates(now = Date.now()): { today: string; defaultFrom: string } {
  const today = dayKey(now);
  return { today, defaultFrom: addDays(today, -13) };
}
