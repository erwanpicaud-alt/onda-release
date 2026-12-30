// Séries récentes d'une sélection d'émissions Radio France, d'après leurs flux RSS : « nouvelles-series.json »,
// que l'onglet Découvrir d'Onda+ télécharge. « series.ts » est la copie de la règle de regroupement de l'appli.
import { readFileSync, writeFileSync } from "node:fs";
import { buildSeries } from "./series.ts";

const THEMES = {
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
    };
  }).filter((e) => !/^retrouvez tous les [ée]pisodes/i.test(e.title));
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
    const show = index.find((s) => plain(s.t).startsWith(plain(title)));
    if (!show) { console.log("absente de l'index :", title); continue; }
    // Une à la fois, avec une pause : on ne presse pas le serveur.
    try { found.push(...await seriesOf(theme, show)); read++; } catch { failed++; console.log("illisible :", title); }
    await new Promise((ok) => setTimeout(ok, 1000));
  }
}
console.log(`${read} flux lus, ${failed} en échec, ${found.length} séries`);
// Trop d'échecs (blocage, panne) : on garde l'ancien fichier.
if (failed > read / 3 || found.length === 0) process.exit(1);
// Une série reprise par deux émissions n'est proposée qu'une fois.
const series = [...new Map(found.map((x) => [plain(x.name), x])).values()];
writeFileSync(new URL("../nouvelles-series.json", import.meta.url), JSON.stringify({ date: Date.now(), series }));
