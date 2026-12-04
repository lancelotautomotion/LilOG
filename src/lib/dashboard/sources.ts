/* ══════════════════════════════════════════════════════════════
   SOURCES.SYS — d'où vient une visite

   Classement en six canaux, calculé une fois, à l'arrivée de la
   visite, à partir de ce que le navigateur sait sans rien stocker :
   le domaine du référent, les paramètres UTM et les identifiants de
   clic de la page d'atterrissage, et l'application qui ouvre le lien
   (les navigateurs intégrés d'Instagram et de TikTok n'envoient
   souvent aucun référent, mais se nomment dans leur user-agent).

   Le « détail » précise le canal : instagram, google, une campagne…
   Il est borné en longueur et en alphabet, car il finit en clé Redis
   et à l'écran du tableau de bord.
   ══════════════════════════════════════════════════════════════ */

export const CHANNELS = ["direct", "organic", "social", "email", "paid", "referral"] as const;
export type Channel = (typeof CHANNELS)[number];

export const CHANNEL_LABELS: Record<Channel, string> = {
  direct: "Direct",
  organic: "Recherche (SEO)",
  social: "Réseaux sociaux",
  email: "E-mail",
  paid: "Publicité",
  referral: "Sites référents",
};

export function isChannel(value: unknown): value is Channel {
  return typeof value === "string" && (CHANNELS as readonly string[]).includes(value);
}

export interface LandingInfo {
  /** Domaine du référent, sans chemin. */
  ref?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  /** Identifiant de clic publicitaire présent dans l'URL : gclid, fbclid, ttclid… */
  clickId?: string;
}

const SEARCH = [
  ["google.", "google"],
  ["bing.com", "bing"],
  ["duckduckgo.com", "duckduckgo"],
  ["search.yahoo.", "yahoo"],
  ["ecosia.org", "ecosia"],
  ["qwant.com", "qwant"],
  ["search.brave.com", "brave"],
  ["yandex.", "yandex"],
  ["baidu.com", "baidu"],
  ["startpage.com", "startpage"],
  ["perplexity.ai", "perplexity"],
  ["chatgpt.com", "chatgpt"],
] as const;

const SOCIAL = [
  ["instagram.com", "instagram"],
  ["facebook.com", "facebook"],
  ["fb.com", "facebook"],
  ["fb.me", "facebook"],
  ["messenger.com", "facebook"],
  ["tiktok.com", "tiktok"],
  ["pinterest.", "pinterest"],
  ["pin.it", "pinterest"],
  ["snapchat.com", "snapchat"],
  ["t.co", "x"],
  ["twitter.com", "x"],
  ["x.com", "x"],
  ["youtube.com", "youtube"],
  ["youtu.be", "youtube"],
  ["linkedin.com", "linkedin"],
  ["lnkd.in", "linkedin"],
  ["reddit.com", "reddit"],
  ["threads.net", "threads"],
  ["threads.com", "threads"],
  ["whatsapp.com", "whatsapp"],
  ["wa.me", "whatsapp"],
  ["vinted.", "vinted"],
  ["linktr.ee", "linktree"],
] as const;

const MAIL = [
  ["mail.google.com", "gmail"],
  ["outlook.", "outlook"],
  ["mail.yahoo.", "yahoo-mail"],
  ["mail.proton.me", "proton"],
] as const;

const PAID_MEDIUMS = new Set(["cpc", "ppc", "paid", "paidsocial", "paid_social", "paid-social", "ads", "ad", "display", "cpm", "sponsored"]);
const MAIL_HINTS = ["email", "e-mail", "newsletter", "mail", "klaviyo", "shopify_email", "mailchimp", "brevo", "resend"];

function hostMatches(host: string, pattern: string): boolean {
  if (pattern.endsWith(".")) return host.includes(pattern) || host.startsWith(pattern);
  return host === pattern || host.endsWith("." + pattern);
}

function lookup(host: string, table: readonly (readonly [string, string])[]): string | null {
  for (const [pattern, name] of table) if (hostMatches(host, pattern)) return name;
  return null;
}

/** Minuscules, lettres / chiffres / . _ - uniquement, 40 caractères au plus. */
export function cleanToken(value: string | undefined | null, max = 40): string {
  return (value ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\w.-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, max);
}

/** Application sociale qui a ouvert la page dans son navigateur intégré. */
function inAppSocial(ua: string): string | null {
  if (/Instagram/i.test(ua)) return "instagram";
  if (/FBAN|FBAV|FB_IAB|FBIOS/i.test(ua)) return "facebook";
  if (/musical_ly|TikTok|BytedanceWebview/i.test(ua)) return "tiktok";
  if (/Pinterest/i.test(ua)) return "pinterest";
  if (/Snapchat/i.test(ua)) return "snapchat";
  return null;
}

export function classifySource(
  landing: LandingInfo,
  userAgent: string,
  ownHosts: string[],
): { channel: Channel; detail: string } {
  const source = cleanToken(landing.utmSource);
  const medium = cleanToken(landing.utmMedium);
  const campaign = cleanToken(landing.utmCampaign);
  const host = cleanToken(landing.ref, 80).replace(/^www\./, "");

  // 1. Paramètres de campagne : c'est l'intention déclarée, elle prime.
  if (source || medium) {
    const detail = campaign ? `${source || medium}/${campaign}`.slice(0, 40) : source || medium;
    if (PAID_MEDIUMS.has(medium)) return { channel: "paid", detail };
    if (MAIL_HINTS.some((h) => medium.includes(h) || source.includes(h))) return { channel: "email", detail };
    if (medium === "social" || lookup(source + ".com", SOCIAL) || SOCIAL.some(([, n]) => n === source)) {
      return { channel: "social", detail };
    }
    if (medium === "organic") return { channel: "organic", detail };
    return { channel: "referral", detail };
  }

  // 2. Identifiants de clic publicitaires sans UTM.
  const click = cleanToken(landing.clickId);
  if (click === "gclid" || click === "gbraid" || click === "wbraid") return { channel: "paid", detail: "google-ads" };
  if (click === "ttclid") return { channel: "paid", detail: "tiktok-ads" };
  if (click === "msclkid") return { channel: "paid", detail: "bing-ads" };

  // 3. Référent.
  if (host && !ownHosts.some((own) => hostMatches(host, own))) {
    const search = lookup(host, SEARCH);
    if (search) return { channel: "organic", detail: search };
    const social = lookup(host, SOCIAL);
    if (social) return { channel: "social", detail: social };
    const mail = lookup(host, MAIL);
    if (mail) return { channel: "email", detail: mail };
    return { channel: "referral", detail: host.slice(0, 40) };
  }

  /* 4. Pas de référent : lien ouvert dans une appli sociale, ou clic Meta
     (fbclid est ajouté à tous les liens sortants de Facebook et Instagram,
     publicité ou non). */
  const app = inAppSocial(userAgent);
  if (app) return { channel: "social", detail: app };
  if (click === "fbclid") return { channel: "social", detail: "meta" };

  return { channel: "direct", detail: "direct" };
}
