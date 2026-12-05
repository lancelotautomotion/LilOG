/* ============================================================
   GUESTBOOK.EXE : les évaluations Vinted sur l'accueil
   ------------------------------------------------------------
   Le livre d'or des pages perso des années 2000, rempli avec les
   avis laissés sur le profil Vinted @lilogshop. But : rassurer une
   première visiteuse qui ne connaît pas encore la boutique.

     à gauche   la capture du profil Vinted (public/vinted-rating.png),
                à remplacer quand le nombre d'évaluations évolue
     à droite   quelques avis recopiés tels quels, en cartes
                « message du livre d'or »

   Les avis sont saisis à la main (ci-dessous) : Vinted n'offre
   pas d'API publique. Les recopier mot pour mot, sans en
   inventer ni en retoucher : ce sont des témoignages.
   Pas de photo de profil des acheteuses (ce sont les leurs) :
   une pastille avec leur initiale à la place.

   ⚠ PAREFEU : Tailwind + feuille locale préfixée `lhv-`.
   ============================================================ */

import { useId } from "react";
import Image from "next/image";
import { LCD, MATRIX, MONO, PINK, WindowFrame } from "@/components/y2k/kit";

/** Lien du profil Vinted (ex. https://www.vinted.fr/member/123456-lilogshop).
 *  Vide : le bouton « Voir tous les avis » n'est pas affiché. */
const VINTED_PROFILE_URL = "https://www.vinted.fr/member/13243501?tab=feedback";

const REVIEWS = [
  { user: "ragtagcloset", text: "Beautiful shoes arrived quickly great seller thank you!", tint: "#ffd6ec" },
  { user: "loloissartier", text: "Très joli haut 😍😍 envoi rapide", tint: "#dcd2ff" },
  { user: "fernanda7125", text: "Transaction parfaite 😀", tint: "#d2f5e3" },
  { user: "archanges7", text: "Tout super top 👍✨🌟 personne adorable 🥰 un tout grand Merci 🙏🌹🤗", tint: "#fff2c2" },
] as const;

const CSS = `
.lhv-card{ transition:transform 160ms ease, box-shadow 160ms ease }
.lhv-card:hover{ transform:translateY(-3px) rotate(0deg) !important; box-shadow:0 10px 0 rgba(42,18,102,.16) }
@media (prefers-reduced-motion: reduce){ .lhv-card{ transition:none } }
`;

/** Rangée de cinq étoiles, la dernière remplie au prorata de la note. */
function Stars({ value, size = 18 }: { value: number; size?: number }) {
  const id = useId();
  return (
    <span className="inline-flex gap-0.5" aria-hidden>
      {[0, 1, 2, 3, 4].map((i) => {
        const fill = Math.max(0, Math.min(1, value - i));
        return (
          <svg key={i} viewBox="0 0 24 24" width={size} height={size}>
            <defs>
              <linearGradient id={`${id}-${i}`}>
                <stop offset={fill} stopColor="#ffc83d" />
                <stop offset={fill} stopColor="#d9d6e6" />
              </linearGradient>
            </defs>
            <path
              d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6-4.9-4.6 6.6-.8z"
              fill={`url(#${id}-${i})`}
              stroke="#b8860b"
              strokeWidth="0.8"
              strokeLinejoin="round"
            />
          </svg>
        );
      })}
    </span>
  );
}

export function VintedReviews() {
  return (
    <section id="avis" className="px-4 pb-[clamp(48px,8vw,96px)] sm:px-6">
      <style>{CSS}</style>
      <div className="mx-auto w-full max-w-[1296px]">
        <WindowFrame
          title="GUESTBOOK.EXE · Avis clients"
          icon="📖"
          bodyClassName="bg-white px-[clamp(16px,4vw,48px)] py-[clamp(24px,4vw,44px)]"
        >
          <div className="grid items-start gap-[clamp(24px,4vw,48px)] lg:items-center lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
            {/* ---------- L'afficheur de note ---------- */}
            <div className="text-center lg:text-left">
              <p
                className={`${MONO} inline-block rounded-[3px] border border-[#0c2a1b] bg-[#04140c] px-2.5 py-1 text-[0.8125rem] font-bold tracking-[0.14em] uppercase`}
                style={{ color: MATRIX, textShadow: "0 0 10px rgba(90,255,160,.55)" }}
              >
                [ TRUST.SYS ] /// VINTED
              </p>

              <h2 className={`${MONO} mt-4 text-[clamp(1.35rem,3.6vw,2.1rem)] leading-[1.15] font-black text-[#2a1266] uppercase`}>
                Elles ont signé le livre d&apos;or 💌
              </h2>

              {/* La capture du profil Vinted, telle quelle : une vraie
                  capture rassure plus qu'un chiffre recomposé. */}
              <figure
                className="mx-auto mt-5 w-full max-w-[340px] -rotate-1 rounded-lg border-2 border-[#2a1266] bg-white p-2 lg:mx-0"
                style={{ boxShadow: "0 6px 0 rgba(42,18,102,.14)" }}
              >
                <Image
                  src="/vinted-rating.png"
                  alt="Profil Vinted Lil'OG (@lilogshop), vendeuse Pro : 384 évaluations"
                  width={526}
                  height={216}
                  sizes="340px"
                  className="h-auto w-full"
                />
                <figcaption
                  className={`${MONO} mt-1.5 border-t border-dashed border-[#c6c2d8] pt-1.5 text-center text-[0.6875rem] font-bold tracking-[0.12em] text-[#6b6382] uppercase`}
                >
                  📸 Capture du profil Vinted
                </figcaption>
              </figure>

              <p className={`${MONO} mt-4 text-[0.9375rem] leading-[1.6] text-[#3b3550]`}>
                Avant le site, il y avait Vinted. Des centaines de pièces envoyées, et autant de
                messages qu&apos;on garde précieusement.
              </p>

              {VINTED_PROFILE_URL && (
                <a
                  href={VINTED_PROFILE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`${MONO} mt-4 inline-block text-[0.875rem] font-bold tracking-[0.06em] uppercase underline decoration-2 underline-offset-4`}
                  style={{ color: PINK }}
                >
                  Voir tous les avis sur Vinted ↗
                </a>
              )}
            </div>

            {/* ---------- Les messages ---------- */}
            <ul className="grid gap-4 sm:grid-cols-2">
              {REVIEWS.map((r, i) => (
                <li
                  key={r.user}
                  className="lhv-card rounded-xl border-2 border-[#2a1266] bg-[#fbfaff] p-4"
                  style={{
                    transform: `rotate(${i % 2 ? 0.8 : -0.8}deg)`,
                    boxShadow: "0 6px 0 rgba(42,18,102,.14)",
                  }}
                >
                  <div className="flex items-center gap-3">
                    <span
                      aria-hidden
                      className={`${LCD} grid h-10 w-10 shrink-0 place-items-center rounded-full border-2 border-[#2a1266] text-[1.5rem] leading-none text-[#2a1266] uppercase`}
                      style={{ background: r.tint }}
                    >
                      {r.user[0]}
                    </span>
                    <div className="min-w-0">
                      <p className={`${MONO} truncate text-[0.875rem] font-bold text-[#2a1266]`}>{r.user}</p>
                      <span role="img" aria-label="5 étoiles sur 5">
                        <Stars value={5} size={15} />
                      </span>
                    </div>
                  </div>
                  <blockquote className={`${MONO} mt-3 text-[0.9375rem] leading-[1.55] text-[#3b3550]`}>
                    « {r.text} »
                  </blockquote>
                  <p
                    className={`${MONO} mt-3 inline-block rounded-sm bg-[#e8fff1] px-1.5 py-0.5 text-[0.6875rem] font-bold tracking-[0.08em] text-[#1B8A3C] uppercase`}
                  >
                    ✓ Achat vérifié · Vinted
                  </p>
                </li>
              ))}
            </ul>
          </div>
        </WindowFrame>
      </div>
    </section>
  );
}
