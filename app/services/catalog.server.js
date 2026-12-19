import prisma from "../db.server";
import sizeGuides from "../data/size-guides.json";
import longueurs from "../data/longueurs.json";
import { shopDomainFor } from "./shop-origin.server";
/**
 * Catalogue pantalon.ma — outil « rechercher_modeles »
 * Lit le catalogue via l'API Storefront publique de Shopify (sans jeton)
 * et ne renvoie QUE les modèles / variantes disponibles en stock.
 */

const API_VERSION = "2025-07";
const CACHE_MS = 3 * 60 * 1000; // le stock est relu toutes les 3 minutes
const cache = new Map(); // shopOrigin -> { at, products }
const tokens = new Map(); // shop domain -> storefront access token


/** Crée (une fois) un jeton Storefront via la session hors-ligne de l'app installée */
async function getStorefrontToken(shopDomain) {
  if (tokens.has(shopDomain)) return tokens.get(shopDomain);
  const session = await prisma.session.findFirst({ where: { shop: shopDomain, isOnline: false } })
    || await prisma.session.findFirst({ where: { shop: shopDomain } });
  if (!session?.accessToken) return null;
  const res = await fetch(`https://${shopDomain}/admin/api/${API_VERSION}/graphql.json`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": session.accessToken },
    body: JSON.stringify({ query: `mutation { storefrontAccessTokenCreate(input: { title: "Lina pantalon.ma" }) { storefrontAccessToken { accessToken } userErrors { message } } }` }),
  });
  const j = await res.json().catch(() => null);
  const token = j?.data?.storefrontAccessTokenCreate?.storefrontAccessToken?.accessToken || null;
  if (!token) console.warn("[Lina] Jeton Storefront non créé:", JSON.stringify(j).slice(0, 300));
  tokens.set(shopDomain, token);
  return token;
}


// Grands types : classique / casual / sport
const STYLE_WORDS = {
  sport: ["milano", "molleton"],
  classique: ["john smith", "classique", "tailleur", "gabardine", "twill"],
  casual: ["casual", "palazzo", "pantalon jupe", "jean", "lin", "viscose", "crepe", "velours", "simili", "sky", "john smith", "rayonne", "tencel"],
};
export function styleOf(product) {
  const hay = norm(`${product.title} ${(product.tags || []).join(" ")}`);
  if (STYLE_WORDS.sport.some((w) => hay.includes(w))) return "sport";
  if (STYLE_WORDS.classique.some((w) => hay.includes(w))) return "classique";
  return "casual";
}
const normStyle = (s) => {
  const w = norm(s);
  if (/sport|milano|molleton|jogg|سبور/.test(w)) return "sport";
  if (/classi|habill|chic|bureau|كلاسيك/.test(w)) return "classique";
  if (/casual|decontract|kajwal|كاجوال/.test(w)) return "casual";
  return "";
};

export const CATALOG_TOOL_NAME = "rechercher_modeles";

export const catalogTool = {
  name: CATALOG_TOOL_NAME,
  description:
    "Recherche dans le catalogue pantalon.ma les modèles DISPONIBLES EN STOCK. " +
    "Renvoie uniquement des produits et variantes en stock (jamais de rupture), avec photo, prix, lien, couleurs et tailles disponibles. " +
    "Si rien ne correspond exactement, renvoie des modèles similaires disponibles (champ 'similaires': true). " +
    "Utilise-le dès que tu connais au moins la couleur ou le type de pantalon souhaité.",
  input_schema: {
    type: "object",
    properties: {
      couleur: { type: "string", description: "Couleur souhaitée en français, ex. 'noir', 'beige', 'bleu marine', 'vert'. Vide si indifférent." },
      type: { type: "string", description: "Type / coupe / matière souhaités, ex. 'large', 'classique droit', 'palazzo', 'pantalon jupe', 'jean', 'flanelle', 'jupe'. Vide si indifférent." },
      taille: { type: "string", description: "Taille souhaitée, ex. '44' ou 'XL'. Vide si inconnue." },
      style: { type: "string", description: "Type de pantalon : 'classique', 'casual' ou 'sport' (sport = milano, molleton, molleton gratté). Vide si indifférent." },
      saison: { type: "string", description: "'hiver', 'ete' ou 'demi-saison' seulement si la cliente demande des modèles pour une saison précise ; sinon vide (saison actuelle par défaut)." },
      parcourir: { type: "boolean", description: "true si la cliente veut d'abord VOIR les modèles avant de donner sa taille : montre les modèles en stock (toutes tailles)." },
      tour_hanches: { type: "number", description: "Tour de hanches COMPLET de la cliente en cm (mesuré sur le corps), si elle l'a donné. L'outil calcule la taille de chaque modèle." },
      tour_taille: { type: "number", description: "Tour de taille COMPLET de la cliente en cm, si elle l'a donné." },
      plus_long: { type: "boolean", description: "true si la cliente veut un pantalon plus long (grande, « plus de longueur », « تزيدو فالطول ») : les modèles les plus longs dans SA taille sortent en premier, avec leur longueur en cm." },
      max: { type: "number", description: "Nombre maximum de modèles à renvoyer (défaut 4)." },
    },
  },
};

const norm = (s) =>
  String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[-_/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const STOP = new Set(["pantalon", "pantalons", "femme", "un", "une", "le", "la", "les", "de", "du", "des", "en", "a", "avec", "et", "modele", "coupe"]);
const LETTER_SIZES = { S: "38", M: "40", L: "42", XL: "44", "2XL": "46", XXL: "46", "3XL": "48", "4XL": "50", "5XL": "52" };

// ---- Guides des tailles : taille conseillée par modèle selon les mesures de la cliente ----
const cleanTitle = (t) => norm(String(t || "").replace(/^Pantalon Femme - /i, "").replace(/[^\p{L}\p{N}\s()-]/gu, ""));
const GUIDE_BY_TITLE = new Map();
for (const g of sizeGuides) for (const m of g.modeles) GUIDE_BY_TITLE.set(cleanTitle(m), g);
// Guide par défaut (modèles sans tableau) : demi-hanches du vêtement
const DEFAULT_GUIDE = { jupe: false, elastique: true, tailles: [38, 40, 42, 44, 46, 48, 50, 52, 54, 56].map((t, i) => ({ taille: String(t), a_min: 32 + 2 * i, a_max: 44 + 2 * i, b: 50 + 2 * i })) };

// Longueur (cm) d'un modèle dans une taille, d'après le tableau des mesures de sa fiche produit
const sansDC = (t) => cleanTitle(t).replace(/\s*\(dc\)\s*$/, "");
const LONGUEUR_BY_TITLE = new Map();
for (const [t, v] of Object.entries(longueurs)) { LONGUEUR_BY_TITLE.set(cleanTitle(t), v); if (!LONGUEUR_BY_TITLE.has(sansDC(t))) LONGUEUR_BY_TITLE.set(sansDC(t), v); }
const NUM_TO_LETTER = { 38: "S", 40: "M", 42: "L", 44: "XL", 46: "2XL", 48: "3XL", 50: "4XL", 52: "5XL" };
export function lengthFor(title, size) {
  const tab = LONGUEUR_BY_TITLE.get(cleanTitle(title)) || LONGUEUR_BY_TITLE.get(sansDC(title)); // même tableau avec ou sans « (DC) »
  if (!tab || !size) return null;
  const parts = String(size).toUpperCase().split(/[\s/-]+/).filter(Boolean); // "42-L" -> ["42","L"]
  for (const x of parts) if (tab[x] != null) return tab[x];
  for (const x of parts) {
    const alt = /^\d+$/.test(x) ? NUM_TO_LETTER[x] : LETTER_SIZES[x];
    if (alt && tab[alt] != null) return tab[alt];
  }
  return null;
}

export function guideFor(title) {
  return GUIDE_BY_TITLE.get(cleanTitle(title)) || null;
}

/** Taille conseillée pour un modèle : la plus petite où le vêtement couvre ses hanches (et sa taille) */
export function recommendSize(title, { tour_hanches, tour_taille } = {}) {
  const hips = Number(tour_hanches) || 0, waist = Number(tour_taille) || 0;
  if (!hips && !waist) return null;
  const g = guideFor(title) || DEFAULT_GUIDE;
  const halfH = hips / 2, halfW = waist / 2;
  for (const r of g.tailles) {
    const okH = !hips || g.jupe || r.b == null || r.b >= halfH;
    const okW = !waist || (r.a_max > r.a_min ? halfW <= r.a_max : r.a_max >= halfW);
    if (okH && okW) return r.taille;
  }
  return null; // aucune taille du modèle ne convient
}

const QUERY = `query Catalogue($cursor: String) {
  products(first: 100, after: $cursor) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id title handle productType tags availableForSale
      collections(first: 15) { nodes { handle } }
      featuredImage { url }
      variants(first: 250) {
        nodes { id availableForSale price { amount } selectedOptions { name value } image { url } }
      }
    }
  }
}`;

// Catalogue gardé en mémoire : si le cache est un peu ancien, on répond tout de suite avec lui
// et on le rafraîchit en arrière-plan (la cliente n'attend jamais le rechargement du stock).
const inflight = new Map();
async function loadCatalog(shopOrigin) {
  const shopDomain = shopDomainFor(new URL(shopOrigin).hostname);
  const hit = cache.get(shopDomain);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.products;
  if (hit && Date.now() - hit.at < 30 * 60 * 1000) {
    refreshCatalog(shopDomain).catch((e) => console.error("[Lina] rafraîchissement catalogue:", e.message));
    return hit.products;
  }
  return refreshCatalog(shopDomain);
}
function refreshCatalog(shopDomain) {
  if (!inflight.has(shopDomain)) {
    inflight.set(shopDomain, fetchCatalog(shopDomain).finally(() => inflight.delete(shopDomain)));
  }
  return inflight.get(shopDomain);
}
/** Préchauffe le catalogue (appelé au démarrage et par /healthz) */
export function warmCatalog(origin = process.env.LINA_SHOP_ORIGIN || "https://pantalon.ma") {
  return loadCatalog(origin).catch((e) => console.error("[Lina] préchauffage catalogue:", e.message));
}
async function fetchCatalog(shopDomain) {
  const token = await getStorefrontToken(shopDomain);

  const products = [];
  let cursor = null;
  for (let page = 0; page < 5; page++) {
    const headers = { "Content-Type": "application/json", Accept: "application/json" };
    if (token) headers["X-Shopify-Storefront-Access-Token"] = token;
    const res = await fetch(`https://${shopDomain}/api/${API_VERSION}/graphql.json`, {
      method: "POST",
      headers,
      body: JSON.stringify({ query: QUERY, variables: { cursor } }),
    });
    const raw = await res.text();
    let json;
    try { json = JSON.parse(raw); } catch { throw new Error(`Storefront API ${res.status}: ${raw.slice(0, 200)}`); }
    if (json.errors) throw new Error("Storefront API: " + JSON.stringify(json.errors).slice(0, 300));
    const conn = json.data.products;
    products.push(...conn.nodes);
    if (!conn.pageInfo.hasNextPage) break;
    cursor = conn.pageInfo.endCursor;
  }
  cache.set(shopDomain, { at: Date.now(), products });
  return products;
}

const opt = (v, re) => (v.selectedOptions.find((o) => re.test(o.name)) || {}).value || "";
const colorOf = (v) => opt(v, /couleur|color|colour/i);
const sizeOf = (v) => opt(v, /taille|size/i);

function sizeMatches(variantSize, wanted) {
  if (!wanted) return true;
  const w = norm(wanted).toUpperCase().replace(/\s/g, "");
  const parts = norm(variantSize).toUpperCase().split(" "); // ex. "44 XL" -> ["44","XL"]
  const num = LETTER_SIZES[w] || w;
  return parts.includes(w) || parts.includes(num) || parts.join("") === w;
}

// Familles de couleurs : la cliente peut dire « grenat », « k7el », « marine »… on rapproche
const COLOR_FAMILIES = [
  ["bordeaux", ["bordeaux", "grenat", "lie de vin", "prune", "cerise", "bourgogne", "rouge fonce", "burgundy", "بوردو", "بوردو"]],
  ["noir", ["noir", "black", "k7el", "k7al", "kahla", "khal", "كحل", "كحلة", "اسود", "أسود"]],
  ["blanc", ["blanc", "ecru", "ivoire", "blanc casse", "white", "byed", "بيض", "بيضاء", "ابيض", "أبيض"]],
  ["beige", ["beige", "camel", "nude", "sable", "creme", "taupe", "cappuccino", "capuccino", "cafe au lait", "latte", "champagne", "بيج", "كابوتشينو"]],
  ["marron", ["marron", "chocolat", "brun", "tabac", "brique", "camel", "moka", "caramel", "noisette", "cognac", "قهوي", "قهوة", "شوكولا"]],
  ["bleu marine", ["bleu marine", "marine", "bleu nuit", "bleu fonce", "indigo", "navy", "مارين", "كحلي"]],
  ["bleu", ["bleu", "jean", "denim", "ciel", "turquoise", "canard", "petrole", "zre9", "زرق", "ازرق", "أزرق"]],
  ["vert", ["vert", "kaki", "khaki", "olive", "sauge", "khder", "خضر", "اخضر", "أخضر"]],
  ["gris", ["gris", "anthracite", "charbon", "chine", "grey", "gray", "رمادي", "رمادية"]],
  ["rose", ["rose", "vieux rose", "poudre", "fuchsia", "pink", "وردي", "روز"]],
  ["rouge", ["rouge", "red", "7mer", "حمر", "احمر", "أحمر"]],
  ["violet", ["violet", "mauve", "lilas", "parme", "موف", "بنفسجي"]],
  ["leopard", ["leopard", "imprime", "tigre", "panthere", "نمر"]],
];
export const familyOf = (s) => {
  const w = norm(s);
  let best = null, len = 0;
  for (const [fam, syns] of COLOR_FAMILIES)
    for (const syn of syns) {
      const n = norm(syn);
      if ((w === n || w.includes(n)) && n.length > len) { best = fam; len = n.length; }
    }
  return best;
};

export function colorMatches(variantColor, wanted) {
  if (!wanted) return true;
  const c = norm(variantColor).replace(/\s?\d+$/, ""); // "vert 1" -> "vert"
  const w = norm(wanted);
  if (c === w || c.startsWith(w + " ") || c.includes(w) || w.includes(c)) return true;
  const fw = familyOf(wanted);
  if (!fw) return false;
  const fc = familyOf(variantColor);
  // « bleu » englobe « bleu marine » ; « bordeaux » englobe « grenat »…
  // Couleurs entre beige et marron (cappuccino, café au lait…) : proposées pour les deux
  if ((fw === "beige" || fw === "marron") && /cappuc+ino|capuc+ino|cafe au lait|latte|caramel|noisette|moka|camel/.test(c)) return true;
  return fc === fw || (fw === "bleu" && fc === "bleu marine");
}

// Saison : octobre → mars = automne/hiver ; avril → septembre = printemps/été
const WARM = ["flanelle", "molleton", "chaud", "velours", "simili", "daim", "cuir", "gabardine", "jean", "milano", "serge", "drape"];
const LIGHT = ["lin", "viscose", "crepe", "crush", "rayonne", "tencel", "broderie", "leger", "legere", "twill"];
export function currentSeason(date = new Date()) {
  const m = date.getMonth() + 1;
  return m >= 10 || m <= 3 ? "hiver" : "ete";
}
// Saisons du site : collections « Sélection HIVER / ETE / DEMI-SAISON » d'abord, sinon matière
const seasonsOf = (product) => {
  const handles = (product.collections?.nodes || []).map((c) => norm(c.handle));
  const out = new Set();
  for (const h of handles) {
    if (h.includes("demi saison")) out.add("demi");
    else if (h.includes("hiver")) out.add("hiver");
    else if (/\bete\b/.test(h)) out.add("ete");
  }
  return out;
};
// Saison suivante : hiver → demi-saison ; été → demi-saison ; demi-saison → hiver (automne) ou été (printemps)
export function nextSeason(season, date = new Date()) {
  if (season === "hiver" || season === "ete") return "demi";
  const m = date.getMonth() + 1;
  return m >= 2 && m <= 7 ? "ete" : "hiver";
}
function seasonScore(product, season = currentSeason()) {
  const hay = norm(`${product.title} ${(product.tags || []).join(" ")}`);
  const warm = WARM.some((w) => hay.includes(w)) || /molleton|milano/.test(hay);
  const light = LIGHT.some((w) => hay.split(" ").includes(w) || hay.includes(" " + w));
  // matière : départage les modèles de la même collection (en hiver : molleton/milano avant le lin)
  const mat = season === "hiver" ? (warm ? 1 : light ? -1 : 0) : season === "ete" ? (light ? 1 : warm ? -1 : 0) : 0;
  const coll = seasonsOf(product);
  if (coll.size) return (coll.has(season) ? 3 : coll.has(nextSeason(season)) ? 2 : -1) + 0.5 * mat;
  if (season === "demi") return 0;
  return mat;
}

// À demande égale : les modèles « CE » (nouvelle collection, toutes tailles et couleurs en stock)
// passent avant les anciennes versions du même modèle, et les fins de série (DC) en dernier.
export function prioriteModele(product) {
  const t = String(product?.title || "");
  if (/\(DC\)/i.test(t)) return -1;
  return /\bCE\b/.test(t) ? 1 : 0;
}

// Grandes familles de coupes : Large (palazzo, pantalon jupe), Droit, À fentes (cigarette)…
const TYPE_SYNONYMS = {
  large: ["large", "palazzo", "pantalon jupe", "wide"],
  wide: ["large", "palazzo", "pantalon jupe"],
  "واسع": ["large", "palazzo", "pantalon jupe"],
  palazzo: ["palazzo"],
  etroit: ["fente", "cigarette"], etroite: ["fente", "cigarette"], "ضيق": ["fente", "cigarette"], fente: ["fente", "cigarette"], fentes: ["fente", "cigarette"], cigarette: ["fente", "cigarette"], slim: ["fente", "cigarette"],
  droit: ["droit"], straight: ["droit"],
  jupe: ["jupe"],
  cuir: ["cuir", "sky"], sky: ["sky", "cuir"], skai: ["sky", "cuir"], daim: ["daim"], suede: ["daim"],
  casual: ["casual"], decontracte: ["casual"],
  classique: ["john smith", "classique"], habille: ["classique"], chic: ["classique"],
};
export function keywordScore(product, type) {
  const words = norm(type).split(" ").filter((x) => x.length > 1 && !STOP.has(x));
  if (!words.length) return 1;
  const hay = norm(`${product.title} ${product.productType} ${(product.tags || []).join(" ")}`);
  return words.filter((w) => (TYPE_SYNONYMS[w] || [w]).some((alt) => hay.includes(norm(alt)))).length / words.length;
}

function shape(product, shopOrigin, couleur, taille) {
  const avail = product.variants.nodes.filter((v) => v.availableForSale);
  const forColor = avail.filter((v) => colorMatches(colorOf(v), couleur));
  const exact = forColor.find((v) => sizeMatches(sizeOf(v), taille)) || forColor[0] || avail[0];
  const colors = [...new Set(avail.map(colorOf).filter(Boolean))];
  const sizes = [...new Set((forColor.length ? forColor : avail).map(sizeOf).filter(Boolean))];
  const variantId = exact?.id?.split("/").pop();
  return {
    id: product.id,
    title: product.title,
    price: exact ? `${Math.round(Number(exact.price.amount))} DH` : "",
    image_url: exact?.image?.url || product.featuredImage?.url || "",
    url: `${shopOrigin}/products/${product.handle}?${variantId ? `variant=${variantId}&` : ""}utm_source=lina&utm_medium=chat`,
    couleur_proposee: exact ? colorOf(exact) : "",
    colors,
    taille_proposee: exact && taille ? sizeOf(exact) : "",
    ...(taille && lengthFor(product.title, exact ? sizeOf(exact) : taille) ? { longueur_cm: lengthFor(product.title, exact ? sizeOf(exact) : taille) } : {}),
    sizes: taille ? [] : sizes,
    in_stock: true,
  };
}

export async function searchCatalog(shopOrigin, args = {}) {
  const { couleur = "" } = args;
  // « étroit » = nos modèles à fentes
  let type = String(args.type || "").replace(/\b(etroit|étroit|étroite|etroite)\b/gi, "à fentes");
  // « chaud / pour l'hiver » = saison, pas un mot du titre (sinon seuls les « Classique … Chaud » sortent)
  const veutChaud = /\b(chaud|chaude|chauds|hiver|warm|chauffant)\b|دافي|سخون|الشتا/i.test(type);
  const veutLeger = /\b(l[ée]ger|l[ée]g[èe]re|frais|fra[îi]che|[ée]t[ée])\b|خفيف|الصيف/i.test(type);
  type = type.replace(/\b(pantalons?|chaud|chaude|chauds|hiver|warm|chauffant|l[ée]ger|l[ée]g[èe]re|frais|fra[îi]che|[ée]t[ée]|pour l')\b|دافي|سخون|الشتا|خفيف|الصيف/gi, " ").trim();
  const taille = String(args.taille || "").trim();
  const mesures = { tour_hanches: Number(args.tour_hanches) || 0, tour_taille: Number(args.tour_taille) || 0 };
  const parMesures = !taille && (mesures.tour_hanches || mesures.tour_taille);
  // taille voulue pour CE modèle : celle de la cliente, ou celle calculée avec le guide du modèle
  const sizeFor = (p) => taille || (parMesures ? recommendSize(p.title, mesures) : "");
  const max = args.parcourir && !taille && !parMesures ? 40 : Math.min(Math.max(Number(args.max) || 4, 1), 8);
  const style = normStyle(args.style);
  const sa = String(args.saison || "");
  const saisonVoulue = veutChaud ? "hiver" : veutLeger ? "ete" : /demi|mi.saison|intersaison|نص/i.test(sa) ? "demi" : /ete|été|printemps|صيف/i.test(sa) ? "ete" : /hiver|automne|شتا/i.test(sa) ? "hiver" : currentSeason();
  let all = (await loadCatalog(shopOrigin)).filter((p) => p.availableForSale);
  // Les jupes ne sont proposées que si la cliente demande une jupe (pas « pantalon jupe »)
  const veutJupe = /\bjupe\b/i.test(type) && !/pantalon\s+jupe/i.test(type);
  if (!veutJupe) all = all.filter((p) => !/^jupe\b/.test(cleanTitle(p.title)));
  else all = all.filter((p) => /^jupe\b/.test(cleanTitle(p.title))); // jupes du site uniquement
  let emprunte = new Set(); // classiques proposés en casual : après les vrais casual / sport
  if (style) {
    // Casual en hiver : peu de modèles chauds → on ajoute le sport (molleton, milano)
    // casual et sport = un seul choix pour la cliente
    const okStyles = style === "casual" || style === "sport" ? ["casual", "sport"] : [style];
    // Casual large : certains classiques larges (gabardine, simili daim…) se portent aussi en casual,
    // mais les flanelles (drapée, légère) restent des classiques. Ces classiques passent APRÈS les vrais casual / sport (milano, molleton…).
    const casualLarge = okStyles.includes("casual") && /\blarge\b/i.test(String(args.type || ""));
    const sameStyle = all.filter((p) => okStyles.includes(styleOf(p)) || (casualLarge && styleOf(p) === "classique" && keywordScore(p, "large") > 0 && !/flanelle/.test(norm(p.title))));
    if (sameStyle.length) emprunte = new Set(sameStyle.filter((p) => !okStyles.includes(styleOf(p))).map((p) => p.id));
    if (sameStyle.length) all = sameStyle;
  }

  // Mode « voir les modèles d'abord » : on montre les modèles en stock sans filtrer la taille
  const parcourir = !!args.parcourir && !taille && !parMesures;
  const fits = (p, useColor, useSize0) => {
    const useSize = useSize0 && !parcourir;
    const t = useSize ? sizeFor(p) : "";
    if (useSize && !t) return false;
    return p.variants.nodes.some(
      (v) =>
        v.availableForSale &&
        (!useColor || colorMatches(colorOf(v), couleur)) &&
        (!useSize || sizeMatches(sizeOf(v), t))
    );
  };

  // Classement : d'abord la correspondance avec la demande, puis les modèles de saison en premier
  const bySeason = (list) =>
    list.map((p) => ({ p, z: seasonScore(p, saisonVoulue) })).sort((a, b) => b.z - a.z).map((x) => x.p);
  // Sport / casual : large et droit sont des coupes proches → l'autre coupe vient juste après
  const tNorm = norm(type);
  // Coupes proches (pour tous les styles) : large ↔ droit, droit ↔ étroit (à fentes) — proposées juste après la coupe demandée
  const prochesTypes = /\blarge\b/.test(tNorm) ? ["droit"] : /\bdroit/.test(tNorm) ? ["large", "fente"] : /fente/.test(tNorm) ? ["droit"] : [];
  const scoreType = (p) => keywordScore(p, type) || (prochesTypes.length ? 0.5 * Math.max(...prochesTypes.map((t) => keywordScore(p, t))) : 0);
  const rank = (list) =>
    list
      .map((p) => ({ p, s: scoreType(p), z: seasonScore(p, saisonVoulue) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s || emprunte.has(a.p.id) - emprunte.has(b.p.id) || b.z - a.z || prioriteModele(b.p) - prioriteModele(a.p))
      .map((x) => x.p);

  const saison = saisonVoulue === "hiver" ? "automne/hiver (modèles chauds proposés en premier)" : saisonVoulue === "demi" ? "demi-saison (modèles mi-saison proposés en premier)" : "printemps/été (modèles légers proposés en premier)";

  // 0bis) mesures incomplètes : il faut les DEUX (hanches + taille) pour décider la taille finale
  if (!taille && parMesures && !(mesures.tour_hanches && mesures.tour_taille)) {
    const manque = mesures.tour_hanches ? "tour_taille" : "tour_hanches";
    return { demande: { couleur, type, taille }, mesure_manquante: manque, rupture: false, similaires: false,
      note: `Il manque le ${manque === "tour_taille" ? "tour de taille" : "tour de hanches"} de la cliente : demande-le (en cm) avant de proposer des modèles.`, products: [] };
  }

  // 0) sans taille : on ne propose rien, Lina demande d'abord la taille
  if (!taille && !parMesures && !parcourir) {
    return { demande: { couleur, type, taille }, besoin_taille: true, similaires: false, rupture: false,
      note: "Taille inconnue : demande d'abord la taille de la cliente avant de proposer des modèles.", products: [] };
  }

  // 1) correspondance exacte : type + couleur + taille, en stock
  let found = rank(all.filter((p) => fits(p, true, true)));

  // 2) rupture : on ne montre rien, on donne les choix possibles (autre couleur du même modèle / autre modèle même couleur)
  if (!found.length) {
    const memeModele = type ? rank(all.filter((p) => fits(p, false, true))).filter((p) => keywordScore(p, type) >= 0.5) : bySeason(all.filter((p) => fits(p, false, true)));
    // couleurs de base (bleu, gris, marron…) disponibles dans sa taille, sans les nuances
    const FAM_LABEL = { noir: "Noir", blanc: "Blanc", beige: "Beige", marron: "Marron", "bleu marine": "Bleu", bleu: "Bleu", vert: "Vert", gris: "Gris", rose: "Rose", rouge: "Rouge", violet: "Violet", bordeaux: "Bordeaux", leopard: "Léopard" };
    const wanted = familyOf(couleur);
    const autresCouleurs = [...new Set(memeModele.flatMap((p) => p.variants.nodes
      .filter((v) => v.availableForSale && sizeMatches(sizeOf(v), sizeFor(p)))
      .map((v) => FAM_LABEL[familyOf(colorOf(v))] || "")))].filter((c) => c && FAM_LABEL[wanted] !== c).slice(0, 8);
    const memeCouleur = couleur ? bySeason(all.filter((p) => fits(p, true, true))) : [];
    const autresModeles = memeCouleur.length;
    // Modèles proches disponibles dans SA taille : d'abord la MÊME COULEUR dans une autre coupe,
    // puis la même coupe dans d'autres couleurs (ex. pas de droit bordeaux en 48 → gabardine large bordeaux, puis droits d'autres couleurs)
    const memeCouleurAutreCoupe = memeCouleur.filter((p) => !memeModele.includes(p));
    const dejaVu = new Set(memeCouleurAutreCoupe.map((p) => p.id));
    let proches = [...memeCouleurAutreCoupe, ...memeModele.filter((p) => !dejaVu.has(p.id))];
    let pourquoi = memeCouleurAutreCoupe.length ? (memeModele.length ? "meme_couleur_puis_meme_coupe" : "meme_couleur") : "meme_coupe";
    if (!proches.length) { proches = bySeason(all.filter((p) => fits(p, false, true))); pourquoi = "taille"; }
    const nbMemeCouleur = Math.min(memeCouleurAutreCoupe.length, max);
    const alternatives = proches.slice(0, max).map((p, i) => ({
      ...shape(p, shopOrigin, i < nbMemeCouleur ? couleur : "", sizeFor(p)),
      ...(parMesures ? { taille_conseillee: sizeFor(p) } : {}),
    }));
    return { demande: { couleur, type, taille }, rupture: true, similaires: alternatives.length > 0, proches: pourquoi, saison,
      meme_couleur_autre_coupe: nbMemeCouleur,
      note: nbMemeCouleur
        ? `Cette coupe n'existe pas dans cette couleur dans sa taille, MAIS la couleur demandée existe dans une autre coupe : les ${nbMemeCouleur} premiers modèles affichés sont dans SA couleur (autre coupe), les suivants sont dans sa coupe (autres couleurs). Ne dis JAMAIS qu'il n'y a plus cette couleur.`
        : "Rupture pour cette couleur dans sa taille. Les modèles affichés sont des modèles PROCHES disponibles dans sa taille ; propose aussi les autres couleurs.",
      autres_couleurs_meme_modele: autresCouleurs, autres_modeles_meme_couleur: autresModeles, products: alternatives };
  }
  const similaires = false;
  // Plus de longueur : les modèles les plus longs dans SA taille d'abord (ordre de la demande gardé à longueur égale)
  const plusLong = !!args.plus_long && !parcourir;
  const longueurDe = (p) => lengthFor(p.title, sizeFor(p)) || 0;
  if (plusLong) found = found.map((p, i) => ({ p, i, l: longueurDe(p) })).sort((a, b) => b.l - a.l || a.i - b.i).map((x) => x.p);
  // Coupe proche (ex. à fentes pour un classique droit) : on garde 2 modèles de la coupe demandée en tête,
  // puis on alterne pour que la coupe proche apparaisse aussi dans les cartes
  if (prochesTypes.length && !parcourir && !plusLong) {
    const exacts = found.filter((p) => keywordScore(p, type) > 0), proches = found.filter((p) => !(keywordScore(p, type) > 0));
    if (exacts.length && proches.length) {
      const mix = exacts.splice(0, 2);
      while (exacts.length || proches.length) { if (proches.length) mix.push(proches.shift()); if (exacts.length) mix.push(exacts.shift()); }
      found = mix;
    }
  }

  // Sans type précisé (classique/casual/sport) : on mélange les styles pour montrer de la variété
  if (!style && found.length > max && !plusLong) {
    const groups = new Map();
    for (const p of found) { const k = styleOf(p); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(p); }
    const mixed = [];
    while (mixed.length < found.length) {
      for (const g of groups.values()) if (g.length) mixed.push(g.shift());
    }
    found = mixed;
  }
  const products = found.slice(0, max).map((p) => ({
    ...shape(p, shopOrigin, couleur, sizeFor(p)),
    ...(parMesures ? { taille_conseillee: sizeFor(p) } : {}),
  }));
  return {
    ...(parcourir ? { parcourir: true } : {}),
    demande: { couleur, type, taille },
    saison,
    similaires,
    rupture: false,
    note: plusLong
      ? "Modèles en stock dans sa taille, du PLUS LONG au moins long (champ longueur_cm = longueur du pantalon dans sa taille). Aucune longueur sur mesure."
      : "Modèles en stock dans sa taille correspondant à la demande.",
    products,
  };
}


/**
 * Pour le rapport : pourquoi une demande n'a pas été trouvée ?
 *  - "jamais"  : aucun modèle de ce type dans cette couleur au catalogue (même épuisé) → modèle que nous n'avons pas
 *  - "taille"  : le modèle/couleur existe mais jamais dans cette taille
 *  - "rupture" : le modèle/couleur/taille existe mais est épuisé
 */
export async function diagnoseDemand(shopOrigin, { type = "", couleur = "", taille = "" }) {
  const all = await loadCatalog(shopOrigin);
  const t = String(type || "").replace(/[ée]troit\w*/i, "à fentes");
  const veutJupe = /\bjupe\b/i.test(t) && !/pantalon\s+jupe/i.test(t);
  const list = all.filter((p) => (veutJupe ? /^jupe\b/ : /^(?!jupe\b)/).test(cleanTitle(p.title)) && (!t || keywordScore(p, t) > 0));
  const vs = list.flatMap((p) => p.variants.nodes).filter((v) => !couleur || colorMatches(colorOf(v), couleur));
  if (!vs.length) return "jamais";
  const vt = vs.filter((v) => !taille || sizeMatches(sizeOf(v), taille));
  if (!vt.length) return "taille";
  return vt.some((v) => v.availableForSale) ? "dispo" : "rupture";
}

/** Pour le rapport : couleurs du catalogue que Lina ne sait pas rattacher à une couleur de base */
export async function unknownColors(shopOrigin) {
  const all = await loadCatalog(shopOrigin);
  const set = new Set();
  for (const p of all) for (const v of p.variants.nodes) { const c = colorOf(v); if (c && !familyOf(c)) set.add(c); }
  return [...set];
}
