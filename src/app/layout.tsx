import type { Metadata } from "next";
import { IBM_Plex_Mono, VT323 } from "next/font/google";
import localFont from "next/font/local";
import Script from "next/script";
import { DEFAULT_OG_IMAGE, SITE_NAME, SITE_URL } from "@/lib/site";
import { LanguageProvider } from "@/lib/i18n-context";
import { CartProvider } from "@/lib/cart-context";
import { SessionProvider } from "@/components/session-provider";
import { CookieConsent } from "@/components/cookie-consent";
import { HolidayCartNotice } from "@/components/holiday-cart-notice";
import { WelcomePopup } from "@/components/welcome-popup";
import { MetaPixel } from "@/components/meta-pixel";
import { ConsentGatedAnalytics } from "@/components/analytics";
import { FirstPartyTracker } from "@/components/first-party-tracker";
import { storeConfigured } from "@/lib/dashboard/redis";
import "./globals.css";

const serif = IBM_Plex_Mono({
  variable: "--font-serif",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const lcd = VT323({
  variable: "--font-lcd",
  subsets: ["latin"],
  weight: ["400"],
});

/* Grenze Gotisch est servie depuis le dépôt, pas depuis Google.
   Le déploiement du 13 août est tombé dessus : le cache de build de Vercel
   avait gardé une feuille de style Google pointant vers un fichier que
   Google avait entre-temps supprimé, et la compilation s'arrêtait sur six
   « Module not found » (404 sur fonts.gstatic.com). Le fichier vit
   désormais dans le dépôt : plus rien à demander à Google au moment du
   build, donc plus de déploiement à la merci de son CDN.
   Fichier variable couvrant les graisses 500 à 700, sous-ensemble latin :
   le seul usage est .msn-display-name, un prénom. */
const gothic = localFont({
  src: "./fonts/grenze-gotisch-latin.woff2",
  variable: "--font-gothic",
  weight: "500 700",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: "Lil'OG · Pre-loved Y2K",
  description: "Vintage Y2K de seconde main, une pièce à la fois · Paris.",
  /* Canonique relative : chaque page se déclare elle-même (sans ses
     paramètres), ce qui évite que les variantes `?utm_…` soient comptées
     comme des pages distinctes. Les fiches et les rayons posent la leur. */
  alternates: { canonical: "./" },
  /* Aperçu d'un lien partagé (DM Instagram, WhatsApp, iMessage, TikTok) :
     sans ces balises, le lien s'affiche nu, sans image ni titre. Les pages
     qui ont leur propre visuel (les fiches produit) surchargent l'image. */
  openGraph: {
    siteName: SITE_NAME,
    locale: "fr_FR",
    type: "website",
    title: "Lil'OG · Pre-loved Y2K",
    description: "Vintage Y2K de seconde main, une pièce à la fois · Paris.",
    images: [DEFAULT_OG_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: "Lil'OG · Pre-loved Y2K",
    description: "Vintage Y2K de seconde main, une pièce à la fois · Paris.",
    images: [DEFAULT_OG_IMAGE.url],
  },
  /* Revendication du domaine chez Pinterest : la plateforme lit cette
     balise sur la page d'accueil pour confirmer que le site nous
     appartient. Ce n'est pas un secret — elle est publique par
     construction — mais la retirer ferait perdre le domaine revendiqué
     (et donc les épingles enrichies et les statistiques). */
  verification: {
    other: {
      "p:domain_verify": "e5b483fe31a2c156482cdd5048206919",
    },
  },
};

const gaId = process.env.NEXT_PUBLIC_GA_ID;

/* Mesure first-party du tableau de bord CEO : le traceur n'est injecté que
   si le stockage (Upstash Redis) est configuré dans Vercel. `data-fp` le
   dit aussi aux événements e-commerce de @/lib/analytics, qui ne partent
   pas sans lui. Lu au build, comme NEXT_PUBLIC_GA_ID : ajouter Redis
   demande un redéploiement. */
const firstParty = storeConfigured();

/*
 * Consent Mode v2, posé avant tout le reste.
 *
 * Google exige que `consent default` soit dans le dataLayer AVANT que
 * gtag ne s'initialise ; d'où `beforeInteractive`, qui injecte ce
 * script dans le HTML initial, alors que <GoogleAnalytics> se charge
 * en `afterInteractive`. Inverser les deux ferait démarrer la mesure
 * sans consentement.
 *
 * Tout part refusé, puis le choix déjà enregistré est rejoué dans la
 * foulée : sans cette relecture, une visiteuse ayant accepté repartirait
 * en « denied » à chaque page. Les signaux publicitaires restent refusés
 * en toutes circonstances — le site n'a pas de régie.
 *
 * Les valeurs dupliquées ici (clé, version, péremption) viennent de
 * `@/lib/consent` : ce script s'exécute avant tout module applicatif et
 * ne peut rien importer. Les modifier d'un côté impose de les modifier
 * de l'autre.
 */
const CONSENT_BOOTSTRAP = `
window.dataLayer=window.dataLayer||[];
function gtag(){dataLayer.push(arguments);}
gtag('consent','default',{
  ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied',
  analytics_storage:'denied',functionality_storage:'denied',
  personalization_storage:'denied',security_storage:'granted',
  wait_for_update:500
});
try{
  var s=localStorage.getItem('lilog_cookie_consent');
  if(s){
    var c=JSON.parse(s);
    if(c&&c.v===2&&typeof c.ts==='number'&&Date.now()-c.ts<15724800000){
      gtag('consent','update',{
        analytics_storage:c.analytics?'granted':'denied',
        functionality_storage:c.preferences?'granted':'denied',
        personalization_storage:c.preferences?'granted':'denied'
      });
    }
  }
}catch(e){}
`;

/* Ce layout ne doit RIEN faire de dynamique. Il chargeait le panier via
   getCartAction(), qui appelle `cookies()` : dans un layout racine, cela
   bascule l'intégralité du site en rendu dynamique — aucune page mise en
   cache, un rendu serveur complet à chaque visite de chaque page, et un
   appel Shopify non caché par page vue pour toute visiteuse ayant un
   panier. C'est ce qui aurait cédé en premier sur un pic de trafic.
   Le panier est désormais chargé par CartProvider après hydratation. */
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="fr" className={`${serif.variable} ${lcd.variable} ${gothic.variable}`}>
      <body className="grain" data-fp={firstParty ? "1" : undefined}>
        {gaId && (
          <Script id="consent-default" strategy="beforeInteractive">
            {CONSENT_BOOTSTRAP}
          </Script>
        )}
        <SessionProvider>
          <LanguageProvider>
            <CartProvider>
              {children}
              {/* Fermeture des fêtes : à l'ajout au panier, ou si le panier
                  contient déjà une pièce. La fenêtre de l'accueil est
                  montée par HomeShell, sur l'accueil seulement. */}
              <HolidayCartNotice />
            </CartProvider>
            <WelcomePopup />
          </LanguageProvider>
        </SessionProvider>
        <CookieConsent />
        <MetaPixel />
        {gaId && <ConsentGatedAnalytics gaId={gaId} />}
        {firstParty && <FirstPartyTracker />}
      </body>
    </html>
  );
}
