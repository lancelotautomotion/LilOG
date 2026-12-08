"use client";

import { signIn } from "next-auth/react";
import { GRID_BG, MONO, WALLPAPER, WindowFrame } from "@/components/y2k/kit";
import { PlasticButton } from "@/components/admin/ui";

/* Écran de connexion de /admin : Google uniquement, seule connexion qui
   prouve la propriété de l'adresse (voir @/lib/auth/admin-policy). */
export function AdminLogin({ callbackUrl = "/admin" }: { callbackUrl?: string }) {
  return (
    <main className="grid min-h-screen place-items-center px-4" style={WALLPAPER}>
      <WindowFrame title="ACCÈS_RESTREINT.SYS" icon="🔒" className="w-full max-w-md" bodyClassName="p-5" bodyStyle={GRID_BG}>
        <p className={`${MONO} text-[1rem] leading-relaxed text-[#1e1640]`}>
          Console de pilotage réservée à l&apos;équipe Lil&apos;OG.
        </p>
        <p className={`${MONO} mt-2 text-[0.875rem] leading-relaxed text-[#4a4566]`}>
          Connexion avec le compte Google autorisé. Les comptes e-mail / mot de passe de la boutique n&apos;y donnent pas
          accès.
        </p>
        <PlasticButton className="mt-4 w-full !py-2.5 !text-[1rem]" onClick={() => signIn("google", { callbackUrl })}>
          Se connecter avec Google
        </PlasticButton>
      </WindowFrame>
    </main>
  );
}
