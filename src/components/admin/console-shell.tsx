"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { signOut } from "next-auth/react";
import { MONO, SectionLabel, VIOLET_BAR, WALLPAPER } from "@/components/y2k/kit";
import { MODULES, moduleOf, type ModuleKey } from "@/lib/admin/modules";

/* ══════════════════════════════════════════════════════════════
   CEO_CONSOLE.EXE — la coque commune aux huit modules

   Barre des tâches violette (titre, état de synchro, actions) et,
   dessous, la barre de navigation 01 → 08. Sur téléphone, la barre
   défile horizontalement et le module ouvert se place de lui-même
   dans le champ de vision.
   ══════════════════════════════════════════════════════════════ */

export function ConsoleShell({
  active,
  email,
  query,
  status,
  actions,
  children,
}: {
  active: ModuleKey;
  email: string;
  /** Période en cours (`range=…`), reportée sur les modules qui en dépendent. */
  query?: string;
  /** État de synchronisation affiché dans la barre (« maj il y a 2 min »). */
  status?: React.ReactNode;
  /** Boutons propres au module (Actualiser…). */
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const mod = moduleOf(active);
  const activeRef = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest", inline: "center" });
  }, []);

  return (
    <main className="min-h-screen pb-16" style={WALLPAPER}>
      <header
        className="sticky top-0 z-40 border-b-2 border-[#2a1370] shadow-[0_4px_0_rgba(24,12,58,0.35)]"
        style={{ background: VIOLET_BAR }}
      >
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5 sm:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <span aria-hidden className="text-[1.25rem]">
              💾
            </span>
            <p className={`${MONO} text-[0.9375rem] font-bold tracking-[0.14em] text-white uppercase`}>
              Lil&apos;OG <span className="text-[#ffd1ee]">▸ CEO_CONSOLE.EXE</span>
            </p>
          </div>
          <div className={`${MONO} flex flex-1 items-center gap-3 text-[0.8125rem] text-white/85`}>{status}</div>
          <div className="flex items-center gap-2 text-white">
            {actions}
            {/* La couleur se pose sur le parent : la règle globale `a { color: inherit }`
                l'emporte sur les classes de couleur posées sur un lien. */}
            <Link
              href="/"
              className={`${MONO} hidden text-[0.8125rem] font-bold underline-offset-2 hover:underline sm:inline`}
            >
              ← boutique
            </Link>
            <button
              type="button"
              onClick={() => signOut({ callbackUrl: "/" })}
              className={`${MONO} cursor-pointer text-[0.8125rem] text-white/80 underline-offset-2 hover:underline`}
              title={email}
            >
              déconnexion
            </button>
          </div>
        </div>

        <nav aria-label="Modules de la console" className="border-t border-white/20 bg-[#1e0f4d]/35">
          <ul className="mx-auto flex max-w-[1600px] snap-x gap-1.5 overflow-x-auto px-3 py-1.5 [scrollbar-width:none] sm:px-6">
            {MODULES.map((m) => {
              const current = m.key === active;
              const href = m.periodic && query ? `${m.href}?${query}` : m.href;
              return (
                <li key={m.key} className={`shrink-0 snap-start ${current ? "text-[#3b1d8f]" : "text-white"}`}>
                  <Link
                    ref={current ? activeRef : undefined}
                    href={href}
                    aria-current={current ? "page" : undefined}
                    className={`${MONO} flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[0.8125rem] font-bold whitespace-nowrap transition-colors ${
                      current
                        ? "border-white bg-white shadow-[2px_2px_0_rgba(24,12,58,0.35)]"
                        : "border-white/25 bg-white/10 hover:bg-white/20"
                    }`}
                  >
                    <span aria-hidden>{m.icon}</span>
                    <span className={current ? "text-[#d3016d]" : "text-[#ffd1ee]"}>{m.n}</span>
                    {m.short}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </header>

      <div className="mx-auto max-w-[1600px] space-y-6 px-3 pt-6 sm:px-6">
        <h1 className="sr-only">
          {mod.n} — {mod.label}
        </h1>
        <SectionLabel n={mod.n} file={mod.label} tone="wallpaper" />
        {children}
      </div>
    </main>
  );
}
