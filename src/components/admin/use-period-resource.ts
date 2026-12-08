"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/* ══════════════════════════════════════════════════════════════
   Chargement d'une ressource de la console, par période

   • Bascule de période instantanée : chaque période chargée reste en
     mémoire ; y revenir affiche aussitôt ses chiffres, rafraîchis en
     arrière-plan s'ils ont plus d'une minute.
   • Pendant un chargement, les chiffres précédents restent affichés,
     estompés, plutôt qu'un écran vide.
   • Rafraîchissement automatique toutes les 2 min, onglet visible.
   ══════════════════════════════════════════════════════════════ */

const AUTO_REFRESH_MS = 120_000;
const STALE_MS = 60_000;

type Entry<T> = { payload?: T; error?: string; at: number };

async function load<T>(url: string, fresh: boolean): Promise<Entry<T>> {
  try {
    const sep = url.includes("?") ? "&" : "?";
    const res = await fetch(`${url}${fresh ? `${sep}fresh=1` : ""}`, { cache: "no-store" });
    const json = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
    if (!res.ok || !json || json.error) throw new Error(json?.error ?? `Erreur ${res.status}`);
    return { payload: json, at: Date.now() };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Erreur réseau", at: Date.now() };
  }
}

export interface PeriodResource<T> {
  /** Données de la période, sinon les dernières chargées (estompées). */
  payload: T | undefined;
  /** Données affichables (absentes en cas d'échec sans données). */
  shown: T | undefined;
  loading: boolean;
  refreshing: boolean;
  /** Échec sans aucune donnée à montrer. */
  fatal: string | null;
  /** Relit en ignorant les caches Shopify (bouton « Actualiser »). */
  refresh: () => void;
  /** Relit avec les caches (après une saisie dans la console). */
  reload: () => void;
}

/** `url` : adresse complète de la ressource, période comprise ; elle sert de clé de cache. */
export function usePeriodResource<T>(url: string): PeriodResource<T> {
  const [entries, setEntries] = useState<Record<string, Entry<T>>>({});
  const [refreshing, setRefreshing] = useState<string | null>(null);
  const loadedAt = useRef(new Map<string, number>());

  const store = useCallback((key: string, entry: Entry<T>) => {
    if (entry.payload) loadedAt.current.set(key, entry.at);
    /* Un échec ne remplace pas des chiffres déjà affichés : il s'y ajoute. */
    setEntries((e) => ({ ...e, [key]: entry.payload ? entry : { ...e[key], error: entry.error, at: e[key]?.at ?? 0 } }));
  }, []);

  useEffect(() => {
    const at = loadedAt.current.get(url);
    if (at && Date.now() - at < STALE_MS) return;
    let cancelled = false;
    load<T>(url, false).then((entry) => {
      if (!cancelled) store(url, entry);
    });
    return () => {
      cancelled = true;
    };
  }, [url, store]);

  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") load<T>(url, false).then((entry) => store(url, entry));
    }, AUTO_REFRESH_MS);
    return () => window.clearInterval(id);
  }, [url, store]);

  const refresh = () => {
    setRefreshing(url);
    load<T>(url, true).then((entry) => {
      store(url, entry);
      setRefreshing((r) => (r === url ? null : r));
    });
  };

  const reload = () => {
    load<T>(url, false).then((entry) => store(url, entry));
  };

  const current = entries[url];
  const fallback = Object.values(entries)
    .filter((e) => e.payload)
    .sort((a, b) => b.at - a.at)[0]?.payload;
  const payload = current?.payload ?? fallback;
  const fatal = current?.error && !current.payload ? current.error : null;

  return {
    payload,
    shown: fatal ? undefined : payload,
    loading: !current?.payload || refreshing === url,
    refreshing: refreshing === url,
    fatal,
    refresh,
    reload,
  };
}
