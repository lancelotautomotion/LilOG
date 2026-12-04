/* ══════════════════════════════════════════════════════════════
   PERIODS.SYS — périodes du tableau de bord, en heure de Paris

   La boutique vit à l'heure de Paris : « aujourd'hui » commence à
   minuit à Paris, pas à minuit UTC (sinon les commandes de 0 h à
   1 h tomberaient sur la veille). Tout est calculé ici, une fois,
   et partagé par le serveur (bornes des requêtes Shopify, clés
   Redis par jour) et par le client (libellés).

   Comparaison : chaque période est confrontée à la précédente de
   même durée, arrêtée à la même heure. Lundi 15 h « 7 derniers
   jours » se compare donc aux 7 jours précédents arrêtés au lundi
   d'avant à 15 h, pas à 7 journées pleines.
   ══════════════════════════════════════════════════════════════ */

export const TZ = "Europe/Paris";
export const RANGE_KEYS = ["today", "7d", "30d", "month", "custom"] as const;
export type RangeKey = (typeof RANGE_KEYS)[number];

export const RANGE_LABELS: Record<RangeKey, string> = {
  today: "Aujourd'hui",
  "7d": "7 derniers jours",
  "30d": "30 derniers jours",
  month: "Ce mois-ci",
  custom: "Personnalisée",
};

/** Plage personnalisée : au-delà, les comparaisons n'ont plus grand sens et Redis n'a plus l'historique. */
export const MAX_CUSTOM_DAYS = 366;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const fmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

type Parts = { y: number; m: number; d: number; h: number; min: number; s: number };

export function parisParts(ms: number): Parts {
  const p: Record<string, string> = {};
  for (const { type, value } of fmt.formatToParts(new Date(ms))) p[type] = value;
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, min: +p.minute, s: +p.second };
}

/** Décalage de Paris par rapport à UTC à cet instant, en ms (+1 h l'hiver, +2 h l'été). */
function offsetMs(ms: number): number {
  const p = parisParts(ms);
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s);
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60_000) * 60_000;
}

/** Instant UTC de minuit à Paris pour cette date. */
export function parisMidnight(day: string): number {
  const [y, m, d] = day.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d);
  const first = guess - offsetMs(guess);
  const second = guess - offsetMs(first);
  return second;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** « 2026-12-03 » : le jour de Paris auquel appartient cet instant. */
export function dayKey(ms: number): string {
  const p = parisParts(ms);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
}

export function hourOf(ms: number): number {
  return parisParts(ms).h;
}

/** Ajoute n jours à une date « AAAA-MM-JJ » (calendrier pur, sans fuseau). */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

export function daysBetween(a: string, b: string): number {
  const [ya, ma, da] = a.split("-").map(Number);
  const [yb, mb, db] = b.split("-").map(Number);
  return Math.round((Date.UTC(yb, mb - 1, db) - Date.UTC(ya, ma - 1, da)) / 86_400_000);
}

export function isDay(value: unknown): value is string {
  if (typeof value !== "string" || !DAY_RE.test(value)) return false;
  return addDays(value, 0) === value; // rejette le 2026-02-31
}

export interface Bucket {
  /** « AAAA-MM-JJ » (jour) ou « AAAA-MM-JJ@HH » (heure). */
  key: string;
  label: string;
}

export interface Period {
  key: RangeKey;
  label: string;
  granularity: "hour" | "day";
  /** Bornes, en ms UTC : [start, end[. */
  start: number;
  end: number;
  prevStart: number;
  prevEnd: number;
  /** Jours de Paris couverts, dans l'ordre (le dernier peut être partiel). */
  days: string[];
  prevDays: string[];
  /** Heure (exclue) à laquelle s'arrête le dernier jour de la période précédente, ou 24. */
  prevCutoffHour: number;
  buckets: Bucket[];
  prevBuckets: Bucket[];
  /** Plage personnalisée telle que demandée. */
  from?: string;
  to?: string;
}

const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];

export function shortDay(day: string): string {
  const [, m, d] = day.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]}`;
}

function dayList(first: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => addDays(first, i));
}

function dayBuckets(days: string[]): Bucket[] {
  return days.map((d) => ({ key: d, label: shortDay(d) }));
}

export type PeriodRequest = { key: RangeKey; from?: string; to?: string };

/**
 * Résout une période. Renvoie null pour une plage personnalisée invalide
 * (dates mal formées, inversées, dans le futur ou trop longue).
 */
export function resolvePeriod(req: PeriodRequest, now = Date.now()): Period | null {
  const today = dayKey(now);
  const startOfToday = parisMidnight(today);
  const hourNow = hourOf(now);
  const label = RANGE_LABELS[req.key];

  if (req.key === "today") {
    const yesterday = addDays(today, -1);
    const prevStart = parisMidnight(yesterday);
    const hours = Array.from({ length: hourNow + 1 }, (_, h) => h);
    return {
      key: "today",
      label,
      granularity: "hour",
      start: startOfToday,
      end: now,
      prevStart,
      prevEnd: prevStart + (now - startOfToday),
      days: [today],
      prevDays: [yesterday],
      prevCutoffHour: hourNow + 1,
      buckets: hours.map((h) => ({ key: `${today}@${pad(h)}`, label: `${pad(h)}h` })),
      prevBuckets: hours.map((h) => ({ key: `${yesterday}@${pad(h)}`, label: `${pad(h)}h` })),
    };
  }

  let first: string;
  let count: number;
  let prevFirst: string;
  let end = now;
  let partial = true;

  if (req.key === "7d" || req.key === "30d") {
    count = req.key === "7d" ? 7 : 30;
    first = addDays(today, -(count - 1));
    prevFirst = addDays(first, -count);
  } else if (req.key === "month") {
    first = today.slice(0, 8) + "01";
    count = daysBetween(first, today) + 1;
    const [y, m] = first.split("-").map(Number);
    prevFirst = m === 1 ? `${y - 1}-12-01` : `${y}-${pad(m - 1)}-01`;
  } else {
    if (!isDay(req.from) || !isDay(req.to)) return null;
    if (req.from > req.to || req.from > today) return null;
    const to = req.to > today ? today : req.to;
    count = daysBetween(req.from, to) + 1;
    if (count > MAX_CUSTOM_DAYS) return null;
    first = req.from;
    prevFirst = addDays(first, -count);
    if (to < today) {
      end = parisMidnight(addDays(to, 1));
      partial = false;
    }
  }

  const start = parisMidnight(first);
  const prevStart = parisMidnight(prevFirst);
  const days = dayList(first, count);
  /* La période précédente a le même nombre de jours (pour « ce mois-ci »,
     les premiers jours du mois précédent), arrêtée à la même heure. */
  const prevDays = dayList(prevFirst, count).filter((d) => d < first);
  /* Mois précédent plus court (le 31 mars face à février) : la période
     précédente est alors le mois entier, sans heure d'arrêt. */
  const truncated = prevDays.length < count;
  const comparesPartially = partial && !truncated;
  const prevEnd = comparesPartially
    ? Math.min(start, parisMidnight(prevDays[prevDays.length - 1]) + (now - startOfToday))
    : start;

  return {
    key: req.key,
    label,
    granularity: "day",
    start,
    end,
    prevStart,
    prevEnd,
    days,
    prevDays,
    prevCutoffHour: comparesPartially ? hourNow + 1 : 24,
    buckets: dayBuckets(days),
    prevBuckets: dayBuckets(prevDays),
    ...(req.key === "custom" ? { from: req.from, to: req.to } : {}),
  };
}

/** Index du créneau (heure ou jour) auquel appartient un instant, ou -1. */
export function bucketIndex(period: Period, ms: number, prev = false): number {
  const day = dayKey(ms);
  if (period.granularity === "hour") {
    const ref = prev ? period.prevDays[0] : period.days[0];
    return day === ref ? hourOf(ms) : -1;
  }
  const list = prev ? period.prevDays : period.days;
  return list.indexOf(day);
}
