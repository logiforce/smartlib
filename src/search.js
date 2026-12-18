/* SmartLib — online book search (covers, authors, summaries).
 * Sources: LitRes (great for Russian books), Open Library, Google Books (optional API key).
 * Requests are made only when the user searches. */
import { requestUrl } from "obsidian";

const BAD = /саммари|кратко|summary|workbook|аудио|анализ|разбор|рабочая тетрадь|комикс|манга|journal/i;

async function getJson(url) {
  const r = await requestUrl({ url, throw: false, headers: { Accept: "application/json" } });
  if (r.status < 200 || r.status >= 300) throw new Error(`HTTP ${r.status}`);
  return r.json;
}

export function htmlToText(html) {
  if (!html) return "";
  const withBreaks = String(html).replace(/<\/(p|div|li)>/gi, "\n\n").replace(/<br\s*\/?>/gi, "\n");
  const doc = new DOMParser().parseFromString(withBreaks, "text/html");
  return cleanDescription(doc.body.textContent || "");
}

/* Drop shop boilerplate: legal warnings in capitals, format notes, age marks. */
export function cleanDescription(text) {
  return String(text || "")
    .replace(/\r\n/g, "\n")
    .split(/\n\s*\n/)
    .map((p) => p.replace(/[ \t]+/g, " ").trim())
    .filter((p) => {
      if (!p) return false;
      const letters = p.replace(/[^\p{L}]/gu, "");
      const upper = p.replace(/[^\p{Lu}]/gu, "");
      if (letters.length > 20 && upper.length / letters.length > 0.6) return false;
      return !/издательский макет|в формате [a-z0-9]+\.pdf|^\d+\+$|содержит нецензурную брань|книга также выходит/i.test(p);
    })
    .join("\n\n")
    .trim();
}

/* "Title. A long subtitle" → "Title" */
export function shortTitle(title) {
  const t = String(title || "").trim();
  const m = t.match(/^(.{4,}?)(?:\. (?=[\p{Lu}\d«"])|: )/u);
  return m && t.length > 34 ? m[1].trim() : t;
}

const norm = (s) => String(s || "").toLowerCase().replace(/ё/g, "е").replace(/[^\p{L}\p{N} ]/gu, " ").replace(/\s+/g, " ").trim();

/* ---------- LitRes ---------- */
async function litres(q) {
  const j = await getJson(`https://api.litres.ru/foundation/api/search?q=${encodeURIComponent(q)}&types=text_book&limit=20`);
  const items = ((j.payload && j.payload.data) || []).map((d) => d.instance).filter(Boolean);
  return items
    .filter((i) => !i.is_adult_content && i.cover_url)
    .map((i) => ({
      source: "LitRes",
      id: "lr:" + i.id,
      title: i.title,
      author: (i.persons || []).filter((p) => p.role === "author").map((p) => p.full_name).join(", "),
      year: "",
      cover: `https://cv1.litres.ru/pub/c/cover_415/${i.id}.jpg`,
      thumb: `https://cv1.litres.ru/pub/c/cover_415/${i.id}.jpg`,
      junk: BAD.test(`${i.title} ${i.subtitle || ""}`),
      votes: (i.rating && i.rating.rated_total_count) || 0,
      details: async () => {
        const d = await getJson(`https://api.litres.ru/foundation/api/arts/${i.id}`);
        const p = (d.payload && d.payload.data) || {};
        return {
          description: htmlToText(p.html_annotation || p.html_annotation_litres || ""),
          subjects: (p.genres || []).map((g) => g.name),
        };
      },
    }));
}

/* ---------- Open Library ---------- */
async function openLibrary(q) {
  const j = await getJson(`https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&limit=15&fields=key,title,author_name,cover_i,first_publish_year,subject`);
  return (j.docs || []).map((d) => ({
    source: "Open Library",
    id: "ol:" + d.key,
    title: d.title,
    author: (d.author_name || []).slice(0, 3).join(", "),
    year: d.first_publish_year ? String(d.first_publish_year) : "",
    cover: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg` : "",
    thumb: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg` : "",
    junk: BAD.test(d.title),
    votes: 0,
    subjects: (d.subject || []).slice(0, 12),
    details: async () => {
      const w = await getJson(`https://openlibrary.org${d.key}.json`);
      const desc = typeof w.description === "string" ? w.description : (w.description && w.description.value) || "";
      return { description: cleanDescription(desc.split(/\n-{3,}|\n\(\[source\]/)[0]), subjects: (d.subject || []).slice(0, 12) };
    },
  }));
}

/* ---------- Google Books ---------- */
async function google(q, key, lang) {
  const url = `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&maxResults=15&printType=books` +
    (lang ? `&langRestrict=${lang}` : "") + (key ? `&key=${encodeURIComponent(key)}` : "");
  const j = await getJson(url);
  return (j.items || []).map((it) => {
    const v = it.volumeInfo || {};
    const img = v.imageLinks && (v.imageLinks.thumbnail || v.imageLinks.smallThumbnail);
    const cover = img ? img.replace(/^http:/, "https:").replace("&edge=curl", "") : "";
    return {
      source: "Google Books",
      id: "gb:" + it.id,
      title: v.title || "",
      author: (v.authors || []).join(", "),
      year: (v.publishedDate || "").slice(0, 4),
      cover: cover ? cover + "&fife=w800" : "",
      thumb: cover,
      junk: BAD.test(v.title || ""),
      votes: v.ratingsCount || 0,
      subjects: v.categories || [],
      details: async () => ({ description: htmlToText(v.description || ""), subjects: v.categories || [] }),
    };
  });
}

/* Which sources to query, in priority order. */
export function sourcesFor(settings, lang) {
  const key = (settings.googleApiKey || "").trim();
  switch (settings.searchProvider) {
    case "litres": return ["litres"];
    case "openlibrary": return ["openlibrary"];
    case "google": return ["google"];
    default:
      if (lang === "ru") return key ? ["litres", "google", "openlibrary"] : ["litres", "openlibrary"];
      return key ? ["google", "openlibrary"] : ["openlibrary", "litres"];
  }
}

/* Search all chosen sources in parallel, rank and merge. */
export async function searchBooks(query, settings, lang) {
  const q = query.trim();
  if (!q) return [];
  const key = (settings.googleApiKey || "").trim();
  const run = { litres: () => litres(q), openlibrary: () => openLibrary(q), google: () => google(q, key, "") };
  const order = sourcesFor(settings, lang);
  const settled = await Promise.allSettled(order.map((s) => run[s]()));
  if (settled.every((r) => r.status === "rejected")) throw settled[0].reason;
  const want = norm(q);
  const words = want.split(" ").filter((w) => w.length > 1);
  const all = [];
  settled.forEach((r, si) => {
    if (r.status !== "fulfilled") return;
    r.value.forEach((b, i) => {
      const hay = norm(`${b.title} ${b.author}`);
      const hits = words.filter((w) => hay.includes(w)).length;
      let score = (words.length ? hits / words.length : 0) * 10;
      if (norm(b.title) === want) score += 4;
      if (b.cover) score += 3;
      if (b.junk) score -= 8;
      score += Math.min(3, Math.log10(1 + b.votes));
      score -= si * 1.5 + i * 0.25;
      all.push({ ...b, score });
    });
  });
  const seen = new Set();
  return all
    .sort((a, b) => b.score - a.score)
    .filter((b) => {
      const k = norm(b.title) + "|" + norm(b.author).split(" ").slice(-1)[0] + "|" + b.source;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, 12);
}

/* Map online subjects/genres onto the user's categories (by name). */
export function matchCategories(subjects, categories) {
  const subs = (subjects || []).map(norm).join(" | ");
  if (!subs) return [];
  return categories.filter((c) => {
    const n = norm(c.name);
    return n.length > 2 && (subs.includes(n) || subs.includes(n.slice(0, Math.max(5, n.length - 2))));
  }).map((c) => c.name).slice(0, 2);
}
