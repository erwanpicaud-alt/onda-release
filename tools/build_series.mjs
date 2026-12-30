// Séries et épisodes récents d'une sélection d'émissions, d'après leurs flux RSS : « nouvelles-series.json »,
// que l'onglet Découvrir d'Onda+ télécharge. « series.ts » est la copie de la règle de regroupement de l'appli.
import { readFileSync, writeFileSync } from "node:fs";
import { buildSeries } from "./series.ts";

const INTEL = "Renseignement et géopolitique";
// Podcasts spécialisés hors Radio France : tout leur contenu va dans la rubrique renseignement et géopolitique.
const OUTSIDE = [
  { t: "Le Collimateur", f: "https://feeds.audiomeans.fr/feed/64ee3763-1a46-44c2-8640-3a69405a3ad8.xml" },
  { t: "Géopolitique (RFI)", f: "https://apis.rfi.fr/products/get_product/rfi_getpodcast_by_nid?token_application=975d23b8-7a07-11e8-9f62-005056a90194&program.entrepriseId=WB1294-RFI-FR-20090930" },
  { t: "Les podcasts de l'IRIS", f: "https://feed.ausha.co/nrdLjilv9q3n" },
  { t: "L'Entretien géopolitique (Les Echos)", f: "https://feeds.acast.com/public/shows/68df983a5f95c3d4193c05f8" },
  { t: "Classé Secret Défense", f: "https://feeds.acast.com/public/shows/6a4e73af0be8a67717afa307" },
];
// Mots qui rattachent à la rubrique un épisode d'une émission généraliste (titre et début du résumé, sans accents).
const KEYWORDS = /\b(espions?|espionnes?|espionnage|services? secrets?|agents? secrets?|services? de renseignement|dgse|dgsi|cia|kgb|fsb|mossad|mi6|nsa|contre espionnage|geopolitiques?|cyberattaques?|ingerences? etrangeres?)\b/;

const THEMES = {
  [INTEL]: ["Affaires étrangères", "Cultures monde", "Les Enjeux internationaux", "Espions, une histoire vraie", "Rendez-vous avec X", "Géopolitique"],
  "Histoire": ["Le Cours de l'histoire", "Concordance des temps", "Face à l'histoire", "Toute une vie", "Une histoire de...", "Les Grandes Traversées", "Rendez-vous avec X", "Espions, une histoire vraie", "2000 ans d'histoire", "Quand les dieux rôdaient"],
  "Société": ["Les pieds sur terre", "LSD, la série documentaire", "Affaires sensibles", "Interception", "Enquêtes sensibles", "Grand Reportage", "Complorama", "Service PJ", "Profession profileuse", "En quête de politique"],
  "Sciences et nature": ["La Terre au carré", "Avec sciences", "La Science CQFD", "Votre cerveau", "La Conversation scientifique", "Les Chantiers de la recherche", "Sciences chrono", "Bestioles"],
  "Idées": ["Avec philosophie", "Sous le soleil de Platon", "Avoir raison avec", "Les Philosophes retrouvés", "Le code a changé", "La Suite dans les idées"],
  "Culture et récits": ["A voix nue", "Les Masterclasses", "Very Good Trip", "Mauvais genres", "La Série fiction", "La Série musicale", "Fiction Lab", "Femmes d'exception", "Les Odyssées", "Signé Arsène Lupin", "Un été avec", "Un hiver avec"],
};
const DAY = 86_400_000, WINDOW = 30 * DAY, PER_SHOW = 3;
const plain = (s) => s.toLowerCase().normalize("NFD").replace(/\p{M}+/gu, "");
const index = JSON.parse(readFileSync(new URL("../index-radiofrance.json", import.meta.url), "utf8")).shows;
const decode = (s) => s.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").trim();

const episodes_ = [];
/** Retient les épisodes récents (ni extraits courts, ni rubriques « … | … ») pour les rangées « Épisodes ». */
function keep(theme, show, episodes) {
  const now = Date.now();
  const window = theme === INTEL ? 60 * DAY : WINDOW;
  const recent = episodes.filter((e) => e.publishedAt > now - window && !e.title.includes("|") && !(e.duration > 0 && e.duration < 600) && e.episodeType !== "trailer" && !/^\[d[ée]couverte/i.test(e.title));
  for (const e of recent.sort((a, b) => b.publishedAt - a.publishedAt)) {
    const item = { show: show.t, feed: show.f, title: e.title, image: e.image ?? show.i, date: e.publishedAt, duration: e.duration || undefined };
    const text = plain(`${e.title} ${e.summary}`).replace(/[^a-z0-9]+/g, " ");
    episodes_.push({ ...item, theme, keyword: false });
    if (theme !== INTEL && KEYWORDS.test(text)) episodes_.push({ ...item, theme: INTEL, keyword: true });
  }
}

/** « 3600 », « 59:12 » ou « 1:02:03 » → secondes. */
const seconds = (s) => (s ? s.split(":").reduce((t, n) => t * 60 + (parseInt(n, 10) || 0), 0) : 0);

async function seriesOf(theme, show) {
  const xml = await (await fetch(show.f, { headers: { "User-Agent": "ONDA-index/1.0 (application radio personnelle)" }, signal: AbortSignal.timeout(30_000) })).text();
  const episodes = [...xml.matchAll(/<item[ >][\s\S]*?<\/item>/g)].map((m, i) => {
    const tag = (t) => decode(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`).exec(m[0])?.[1] ?? "");
    return {
      id: String(i), title: tag("title"), publishedAt: Date.parse(tag("pubDate")) || 0,
      number: Number(tag("itunes:episode")) || undefined, season: Number(tag("itunes:season")) || undefined,
      episodeType: tag("itunes:episodeType") || undefined,
      audioUrl: /<enclosure[^>]*url="([^"]+)"/.exec(m[0])?.[1] ?? "",
      image: /<itunes:image[^>]*href="([^"]+)"/.exec(m[0])?.[1],
      duration: seconds(tag("itunes:duration")),
      summary: tag("description").replace(/<[^>]+>/g, " ").slice(0, 300),
    };
  }).filter((e) => !/^retrouvez tous les [ée]pisodes/i.test(e.title));
  show.i ??= /<itunes:image[^>]*href="([^"]+)"/.exec(xml)?.[1];
  keep(theme, show, episodes);
  const now = Date.now();
  return [...new Set([...buildSeries(episodes).values()].map((p) => p.series))].flatMap((s) => {
    const dates = [...s.episodes, ...(s.repeats ?? [])].map((e) => e.publishedAt);
    if (!s.name || s.name.includes("|") || /^saison /i.test(s.name) || s.episodes.length < 2 || Math.min(...dates) < now - WINDOW) return [];
    // « [BEST OF] Titre » et « Titre : Titre » : on garde le titre seul.
    const [head, tail] = s.name.replace(/^\[[^\]]*\]\s*/, "").split(/\s+:\s+/);
    const name = tail && plain(head).replace(/\W/g, "") === plain(tail).replace(/\W/g, "") ? head : s.name.replace(/^\[[^\]]*\]\s*/, "");
    return [{ theme, show: show.t, feed: show.f, name, count: s.episodes.length, image: s.episodes[0].image ?? show.i, latest: Math.max(...dates) }];
  }).sort((a, b) => b.latest - a.latest).slice(0, PER_SHOW);
}

const found = [];
let read = 0, failed = 0;
for (const [theme, titles] of Object.entries(THEMES)) {
  for (const title of titles) {
    // Titre exact d'abord : « Géopolitique » ne doit pas attraper une autre émission qui commence pareil.
    const show = index.find((s) => plain(s.t) === plain(title)) ?? index.find((s) => plain(s.t).startsWith(plain(title)));
    if (!show) { console.log("absente de l'index :", title); continue; }
    // Une à la fois, avec une pause : on ne presse pas le serveur.
    try { found.push(...await seriesOf(theme, show)); read++; } catch { failed++; console.log("illisible :", title); }
    await new Promise((ok) => setTimeout(ok, 1000));
  }
}
for (const show of OUTSIDE) {
  try { found.push(...await seriesOf(INTEL, { ...show })); read++; } catch { failed++; console.log("illisible :", show.t); }
}
console.log(`${read} flux lus, ${failed} en échec, ${found.length} séries`);
// Trop d'échecs (blocage, panne) : on garde l'ancien fichier.
if (failed > read / 3 || found.length === 0) process.exit(1);
// Une série reprise par deux émissions n'est proposée qu'une fois.
const series = [...new Map(found.map((x) => [plain(x.name), x])).values()];
// Épisodes : les plus récents de chaque thème, quelques-uns par émission, chacun une fois.
const episodes = [];
for (const theme of Object.keys(THEMES)) {
  const perShow = new Map(), seen = new Set();
  const mine = episodes_.filter((e) => e.theme === theme).sort((a, b) => b.date - a.date);
  for (const e of mine) {
    const n = perShow.get(e.show) ?? 0, key = plain(e.title);
    if (seen.has(key) || n >= (theme === INTEL ? 6 : 3) || seen.size >= (theme === INTEL ? 40 : 30)) continue;
    perShow.set(e.show, n + 1);
    seen.add(key);
    const { keyword, ...item } = e;
    episodes.push(item);
  }
}
console.log(`${episodes.length} épisodes`);
writeFileSync(new URL("../nouvelles-series.json", import.meta.url), JSON.stringify({ date: Date.now(), series, episodes }));
