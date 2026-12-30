import type { Episode } from "./PodcastStore";

/**
 * Séries d'épisodes, sans jamais inventer de numéro :
 * 1. numérotation du flux (itunes:season / itunes:episode, ou podcast:season / podcast:episode) :
 *    une série = une saison (ou tout le flux sans saison). Retenue seulement si les numéros sont uniques
 *    et assez serrés (pas « 542, 5421, 543… » comme certains flux qui détournent la balise) ;
 * 2. sinon, titres « 2/4 », « (2/4) », « épisode 2 sur 4 » : une série = les épisodes au même début de titre
 *    et au même total, publiés à la suite (une émission comme LSD enchaîne les séries en 4 épisodes).
 * 3. enfin, pour les podcasts de Radio France seulement, un même début de titre « Napoléon : … » sur au moins deux épisodes (sans numéro ni total annoncé).
 * Bandes-annonces et bonus (itunes:episodeType) restent hors série.
 */
export interface Series {
  key: string;
  /** Nom à afficher : début de titre commun (« Histoires de tailles ») ou « Saison 2 ». */
  name?: string;
  /** Épisodes dans l'ordre de la série. */
  episodes: Episode[];
  /** Total annoncé : « sur N ». */
  total: number;
  /** Total inconnu (« partie 1 », « partie 2 » sans « sur N ») : total = plus grand numéro vu. */
  partial?: boolean;
  /** Regroupée sur le seul début de titre : ni numéro ni total annoncés. */
  heading?: boolean;
  /** Rediffusions et doublons du même épisode (même numéro, même titre) : rangés avec la série, hors de sa liste. */
  repeats?: Episode[];
  /** Numéro de l'épisode que chaque rediffusion répète (identifiant → numéro dans la série). */
  repeatNumbers?: Map<string, number>;
}

export interface SeriesPlace {
  series: Series;
  /** Rang dans series.episodes. */
  index: number;
  /** Numéro de l'épisode (flux ou titre). */
  number: number;
  /** « Épisode 3 sur 8 » (« Saison 2 · Épisode 3 sur 8 » s'il y a des saisons). */
  label: string;
}

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}+/gu, "").replace(/[^a-z0-9]+/g, " ").trim();

/** « … 2/4 : … », « (2/4) », « Épisode 2/4 », « épisode 2 sur 4 », « Ep. 2/4 ». */
const TITLE_PATTERN = /(?:^|[\s([«–—·-])((?:[ée]pisode|ep\.?|[ée]p\.?|partie|chapitre|volet)\s*)?(\d{1,2})\s*(?:\/|sur)\s*(\d{1,2})(?=\s*(?:$|[)\]»:–—·.,-]))/i;

interface TitleMatch { prefix: string; n: number; total: number; subtitle: string }

function titleNumber(title: string): TitleMatch | undefined {
  const m = TITLE_PATTERN.exec(title);
  if (!m) return undefined;
  const n = Number(m[2]);
  const total = Number(m[3]);
  if (n < 1 || total < 2 || n > total || total > 60) return undefined;
  // Avec « sur » ou un mot-clé, c'est sans ambiguïté ; « 2/4 » seul doit être suivi de « : », d'une parenthèse ou finir le titre.
  const after = title.slice(m.index + m[0].length).trimStart();
  const keyword = Boolean(m[1]) || /sur/i.test(m[0]);
  const bracketed = /[(\[«]\s*\d+\s*\/\s*\d+\s*[)\]»]/.test(m[0] + after.slice(0, 1));
  if (!keyword && !bracketed && after !== "" && !/^[:–—·-]/.test(after)) return undefined;
  const prefix = title.slice(0, m.index).replace(/[\s(:–—·|-]+$/, "").trim();
  return { prefix, n, total, subtitle: norm(title.slice(m.index + m[0].length)) };
}

const isExtra = (e: Episode) => e.episodeType === "trailer" || e.episodeType === "bonus";

function feedSeries(episodes: Episode[]): Series[] {
  const groups = new Map<number, Episode[]>();
  for (const e of episodes) {
    if (e.number === undefined || e.number < 1 || isExtra(e)) continue;
    const season = e.season ?? 0;
    groups.set(season, [...(groups.get(season) ?? []), e]);
  }
  const seasons = [...groups.keys()].filter((s) => s > 0);
  const out: Series[] = [];
  for (const [season, list] of groups) {
    if (list.length < 2) continue;
    const numbers = new Set(list.map((e) => e.number));
    const max = Math.max(...list.map((e) => e.number ?? 0));
    if (numbers.size !== list.length || max > list.length * 2 + 2) continue;
    out.push({
      key: `s${season}`,
      name: season > 0 && seasons.length > 0 ? `Saison ${season}` : undefined,
      episodes: [...list].sort((a, b) => (a.number ?? 0) - (b.number ?? 0)),
      total: max,
    });
  }
  return out;
}

/** Ajoute une rediffusion de l'épisode numéro [n] à la série. */
function addRepeat(series: Series, e: Episode, n: number) {
  (series.repeats ??= []).push(e);
  (series.repeatNumbers ??= new Map()).set(e.id, n);
}

function titleSeries(episodes: Episode[]): Series[] {
  const matched = episodes
    .filter((e) => !isExtra(e))
    .map((e) => ({ e, m: titleNumber(e.title) }))
    .filter((x): x is { e: Episode; m: TitleMatch } => Boolean(x.m))
    .sort((a, b) => a.e.publishedAt - b.e.publishedAt || a.m.n - b.m.n);

  // Une même série peut être publiée sous des titres plus ou moins longs (« Molière » / « Molière, le chien et le
  // loup ») : à total égal, un début de titre qui commence par un autre (aux mots entiers) désigne la même série.
  const prefixes = new Map<number, string[]>();
  for (const { m } of matched) prefixes.set(m.total, [...new Set([...(prefixes.get(m.total) ?? []), norm(m.prefix)])]);
  const root = (total: number, p: string) =>
    p === "" ? p : [...(prefixes.get(total) ?? [])].filter((q) => q !== "" && (p === q || p.startsWith(`${q} `))).sort((a, b) => a.length - b.length)[0] ?? p;
  const names = new Map<string, string>();
  for (const { m } of matched) {
    const k = `${root(m.total, norm(m.prefix))}|${m.total}`;
    // Nom affiché : le plus complet.
    if (m.prefix.length > (names.get(k)?.length ?? -1)) names.set(k, m.prefix);
  }

  type Open = { series: Series; byNumber: Map<number, { e: Episode; subtitle: string }> };
  const open = new Map<string, Open>();
  const out: Series[] = [];
  for (const { e, m } of matched) {
    const key = `${root(m.total, norm(m.prefix))}|${m.total}`;
    const cur = open.get(key);
    const same = cur?.byNumber.get(m.n);
    if (cur && !same) {
      cur.series.episodes.push(e);
      cur.byNumber.set(m.n, { e, subtitle: m.subtitle });
      continue;
    }
    // Même numéro et même titre : rediffusion ou doublon ; l'exemplaire le plus récent représente l'épisode.
    if (cur && same && same.subtitle === m.subtitle) {
      const list = cur.series.episodes;
      list[list.indexOf(same.e)] = e;
      addRepeat(cur.series, same.e, m.n);
      cur.byNumber.set(m.n, { e, subtitle: m.subtitle });
      continue;
    }
    // Même numéro, autre titre : une autre série du même nom (LSD enchaîne ainsi ses séries en 4 épisodes).
    const series: Series = { key: `${key}|${e.id}`, name: names.get(key) || undefined, episodes: [e], total: m.total };
    open.set(key, { series, byNumber: new Map([[m.n, { e, subtitle: m.subtitle }]]) });
    out.push(series);
  }
  // Une série republiée sous un autre nom (« Pétain » / « Le fantôme de Philippe Pétain ») : mêmes titres d'épisodes
  // aux mêmes numéros. On ne regroupe que sur cette preuve, jamais sur le seul nom.
  const subtitles = (x: Series) => new Map(x.episodes.map((e) => [titleNumber(e.title)?.n ?? 0, titleNumber(e.title)?.subtitle ?? ""]));
  const merged = new Set<Series>();
  for (const b of out) {
    if (merged.has(b)) continue;
    const bSubs = subtitles(b);
    const host = out.find((a) => a !== b && !merged.has(a) && a.total === b.total && a.episodes.length >= b.episodes.length
      && [...bSubs].filter(([n, t]) => t !== "" && subtitles(a).get(n) === t).length >= Math.min(2, b.episodes.length));
    if (!host) continue;
    const hostSubs = subtitles(host);
    for (const e of b.episodes) {
      const n = titleNumber(e.title)?.n ?? 0;
      const there = host.episodes.find((x) => titleNumber(x.title)?.n === n);
      if (!there) { host.episodes.push(e); continue; }
      if (hostSubs.get(n) !== bSubs.get(n)) continue;
      const newer = e.publishedAt > there.publishedAt;
      host.episodes[host.episodes.indexOf(there)] = newer ? e : there;
      addRepeat(host, newer ? there : e, n);
    }
    for (const r of b.repeats ?? []) addRepeat(host, r, b.repeatNumbers?.get(r.id) ?? 0);
    if ((b.name?.length ?? 0) > (host.name?.length ?? 0)) host.name = b.name;
    merged.add(b);
  }
  const sorted = out.filter((s) => !merged.has(s) && s.episodes.length >= 2);

  // Épisodes sans numéro (ou d'une série trop courte) qui reprennent le titre d'un épisode d'une série :
  // « Cléopâtre - Dans l'ombre d'Alexandre » republie « Cléopâtre, le génie politique 1/5 : Dans l'ombre d'Alexandre ».
  const placed = new Set(sorted.flatMap((x) => [...x.episodes, ...(x.repeats ?? [])].map((e) => e.id)));
  const wordPrefix = (a: string, b: string) => a === b || a.startsWith(`${b} `) || b.startsWith(`${a} `);
  for (const e of episodes) {
    if (placed.has(e.id) || isExtra(e)) continue;
    const t = titleNumber(e.title);
    const split = /^(.+?)\s+[-–—:]\s+(.+)$/.exec(e.title);
    const prefix = norm(t ? t.prefix : split?.[1] ?? "");
    const subtitle = t ? t.subtitle : norm(split?.[2] ?? "");
    if (!prefix || subtitle.length < 12) continue;
    for (const s of sorted) {
      const name = norm(s.name ?? "");
      if (!name || !wordPrefix(prefix, name)) continue;
      const rep = s.episodes.find((x) => {
        const sub = titleNumber(x.title)?.subtitle ?? "";
        return sub === subtitle || (sub.length >= 12 && (sub.includes(subtitle) || subtitle.includes(sub)));
      });
      if (!rep) continue;
      addRepeat(s, e, titleNumber(rep.title)?.n ?? 0);
      placed.add(e.id);
      break;
    }
  }

  // Dans l'ordre de la série (numéro du titre), non des dates.
  for (const s of sorted) {
    const numbers = new Map(s.episodes.map((e) => [e.id, titleNumber(e.title)?.n ?? 0]));
    s.episodes.sort((a, b) => (numbers.get(a.id) ?? 0) - (numbers.get(b.id) ?? 0));
  }
  return sorted;
}

/** « (partie 2) », « Partie 2 », « épisode 2 » en fin de titre, sans total. */
const PART_PATTERN = /[\s([«–—-]((?:partie|part|[ée]pisode|volet)\s*(\d{1,2}))\s*[)\]»]?\s*$/i;

/**
 * Séries annoncées par « partie N » sans total (« Perceval et la quête du Graal (partie 1) », « … (partie 2) »).
 * Même début de titre, numéros qui se suivent, publiés à moins de 3 mois d'écart. Les épisodes déjà rangés sont ignorés.
 */
function partSeries(episodes: Episode[], taken: Set<string>): Series[] {
  const groups = new Map<string, { e: Episode; n: number; prefix: string }[]>();
  for (const e of episodes) {
    if (taken.has(e.id) || isExtra(e)) continue;
    const m = PART_PATTERN.exec(e.title);
    if (!m) continue;
    const n = Number(m[2]);
    const prefix = e.title.slice(0, m.index).replace(/[\s(:–—-]+$/, "").trim();
    if (n < 1 || n > 20 || norm(prefix).length < 6) continue;
    const key = norm(prefix);
    groups.set(key, [...(groups.get(key) ?? []), { e, n, prefix }]);
  }
  const out: Series[] = [];
  for (const [key, list] of groups) {
    list.sort((a, b) => a.e.publishedAt - b.e.publishedAt || a.n - b.n);
    let cur: typeof list = [];
    const flush = () => {
      if (cur.length >= 2) {
        const eps = [...cur].sort((a, b) => a.n - b.n);
        out.push({ key: `part|${key}|${eps[0].e.id}`, name: eps[0].prefix, episodes: eps.map((x) => x.e), total: Math.max(...eps.map((x) => x.n)), partial: true });
      }
      cur = [];
    };
    for (const x of list) {
      const gap = cur.length ? x.e.publishedAt - cur[cur.length - 1].e.publishedAt : 0;
      if (cur.some((c) => c.n === x.n) || gap > 90 * 86_400_000) flush();
      cur.push(x);
    }
    flush();
  }
  return out;
}

/** Débuts de titre (sans accents ni ponctuation) qui nomment une rubrique, pas une série. */
const NOT_A_HEADING = /^(rediff\w*|extraits?|bonus|bande annonce|episode|partie|best of|inedit|exclu\w*|l invitee?s?( .*)?|(.* )?l essentiel|la? chronique( .*)?)$/;

/** Ailleurs que chez Radio France, ce début de titre est le plus souvent un thème, un invité ou une chronique. */
const fromRadioFrance = (e: Episode) => /radiofrance/i.test(e.audioUrl ?? "");

/**
 * « Napoléon : Austerlitz », « Napoléon : Trafalgar » : au moins deux sujets différents sous le même début de titre,
 * dans l'ordre de parution. Un début porté par presque tous les épisodes n'est que le nom de la rubrique : ignoré.
 */
function headingSeries(episodes: Episode[], taken: Set<string>): Series[] {
  const groups = new Map<string, { name: string; items: { e: Episode; subject: string }[] }>();
  for (const e of episodes) {
    if (taken.has(e.id) || isExtra(e) || !fromRadioFrance(e)) continue;
    const m = /^(.{3,60}?)\s*:\s+(.+)$/.exec(e.title);
    if (!m) continue;
    const key = norm(m[1]);
    if (key.length < 3 || m[1].includes("|") || NOT_A_HEADING.test(key)) continue; // « Rubrique | sujet » : un extrait
    const group = groups.get(key) ?? { name: m[1].trim(), items: [] };
    group.items.push({ e, subject: norm(m[2]) });
    groups.set(key, group);
  }
  const out: Series[] = [];
  for (const [key, { name, items }] of groups) {
    if (items.length > 4 && items.length > episodes.length * 0.8) continue;
    items.sort((a, b) => a.e.publishedAt - b.e.publishedAt);
    // Même sujet : rediffusion, l'exemplaire le plus récent représente l'épisode.
    const bySubject = new Map<string, Episode>();
    const repeats: Episode[] = [];
    for (const { e, subject } of items) {
      const older = bySubject.get(subject);
      if (older) repeats.push(older);
      bySubject.set(subject, e);
    }
    if (bySubject.size < 2) continue;
    const list = [...bySubject.values()].sort((a, b) => a.publishedAt - b.publishedAt);
    out.push({ key: `head|${key}`, name, episodes: list, total: list.length, heading: true, repeats });
  }
  return out;
}

/** Place de chaque épisode dans sa série (identifiant d'épisode → place). */
export function buildSeries(episodes: Episode[]): Map<string, SeriesPlace> {
  const fromFeed = feedSeries(episodes);
  const byTitle = fromFeed.length > 0 ? fromFeed : titleSeries(episodes);
  const taken = new Set(byTitle.flatMap((x) => [...x.episodes, ...(x.repeats ?? [])].map((e) => e.id)));
  const parts = partSeries(episodes, taken);
  parts.forEach((x) => x.episodes.forEach((e) => taken.add(e.id)));
  const all = [...byTitle, ...parts, ...headingSeries(episodes, taken)];
  const places = new Map<string, SeriesPlace>();
  for (const series of all) {
    const place = (e: Episode, index: number) => {
      const number = e.number && fromFeed.length > 0 ? e.number : titleNumber(e.title)?.n ?? (series.partial ? Number(PART_PATTERN.exec(e.title)?.[2]) || index + 1 : index + 1);
      const label = series.heading ? `Série de ${series.total}` : series.partial ? `Partie ${number}` : `${series.name?.startsWith("Saison") ? `${series.name} · ` : ""}Épisode ${number} sur ${series.total}`;
      return { series, index, number, label };
    };
    series.episodes.forEach((e, index) => places.set(e.id, place(e, index)));
    // Rediffusions : même place que l'épisode retenu.
    for (const r of series.repeats ?? []) {
      const n = series.repeatNumbers?.get(r.id);
      const index = series.heading
        ? series.episodes.findIndex((e) => norm(e.title) === norm(r.title))
        : series.episodes.findIndex((e) => titleNumber(e.title)?.n === n);
      if (index >= 0) places.set(r.id, place(r, index));
    }
  }
  return places;
}
