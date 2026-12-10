import { createHash } from "node:crypto";
import { XMLParser } from "fast-xml-parser";
import { matchJob } from "./matching.js";
import { readStore, updateStore } from "./store.js";

const MAX_FEED_BYTES = 8 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 20_000;
const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", textNodeName: "#text", removeNSPrefix: true });
let activeSync = null;

function roleQueries(profile) {
  const terms = [...(profile.roles || []), ...(profile.skills || [])];
  const cvText = String(profile.cvText || "").toLowerCase();
  // CV terms only supplement explicit interests when those terms appear in the user's stated target roles.
  // This avoids turning incidental CV vocabulary into unintended search intent.
  for (const role of profile.roles || []) {
    for (const token of String(role).toLowerCase().split(/[^a-z0-9+#.]+/)) {
      if (token.length <= 2) {continue;}
      if (cvText.includes(token) && !terms.some((term) => term.toLowerCase() === token)) {terms.push(token);}
    }
  }
  const unique = new Set();
  for (const term of terms) {
    const clean = String(term).trim();
    if (clean) {unique.add(clean);}
    if (unique.size === 8) {break;}
  }
  return [...unique];
}

function withProfileQuery(source, profile) {
  if (source.id !== "remotive") {return source;}
  const queries = roleQueries(profile);
  if (!queries.length) {return source;}
  const url = new URL(source.url);
  url.searchParams.delete("search");
  url.searchParams.set("search", queries.join(" "));
  return { ...source, url: url.toString() };
}

function profileScore(job, profile) {
  return ({ strong: 2, possible: 1, low: 0 })[matchJob(job, profile).band] ?? 0;
}

function asText(value) {
  if (typeof value === "string" || typeof value === "number") {return String(value);}
  if (value && typeof value === "object") {return String(value["#text"] || "");}
  return "";
}

function decodeEntities(value) {
  const named = { amp: "&", apos: "'", bull: "•", gt: ">", lt: "<", nbsp: " ", ndash: "–", mdash: "—", quot: '"', rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };
  let text = value;
  for (let pass = 0; pass < 2; pass += 1) {
    text = text.replaceAll(/&(#(?:x[\da-f]+|\d+)|[a-z]+);/gi, (entity, key) => {
      if (key[0] !== "#") {return named[key.toLowerCase()] ?? entity;}
      const point = key[1].toLowerCase() === "x" ? Number.parseInt(key.slice(2), 16) : Number.parseInt(key.slice(1), 10);
      return Number.isInteger(point) && point > 0 && point <= 1_114_111 ? String.fromCodePoint(point) : "";
    });
  }
  return text;
}

function plainText(value) {
  return decodeEntities(asText(value).replaceAll(/<br\s*\/?>/gi, "\n").replaceAll(/<\/(p|li|h[1-6])\s*>/gi, "\n").replaceAll(/<[^>]+>/g, " "))
    .replaceAll(/[\t\f\v ]+/g, " ")
    .replaceAll(/ *\n */g, "\n")
    .replaceAll(/\n{3,}/g, "\n\n")
    .trim();
}

function normalizeUrl(value) {
  try {
    const url = new URL(asText(value).trim());
    if (!/^https?:$/.test(url.protocol)) {return "";}
    url.hash = "";
    return url.toString();
  } catch {
    return "";
  }
}

function validDate(value) {
  const parsed = value ? new Date(value) : null;
  return parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString() : null;
}

function makeJob({ source, title, company, location, description, url, postedAt, tags = [] }) {
  const canonicalUrl = normalizeUrl(url);
  if (!title || !canonicalUrl) {return null;}
  const id = createHash("sha256").update(canonicalUrl.toLowerCase()).digest("hex").slice(0, 24);
  const cleanTitle = plainText(title);
  const cleanDescription = plainText(description || "");
  const companyFromDescription = cleanDescription.match(/(?:company|employer|entity)\s*:\s*([^;\n]+)/i)?.[1];
  const companyFromTitle = cleanTitle.match(/\bat\s+(.+)$/i)?.[1];
  const cleanCompany = plainText(company || companyFromTitle || companyFromDescription || "Company not listed");
  return {
    id,
    title: cleanTitle.slice(0, 240),
    company: cleanCompany.slice(0, 160),
    location: plainText(location || "Location not listed").slice(0, 180),
    description: cleanDescription.slice(0, 12_000),
    url: canonicalUrl,
    postedAt: validDate(postedAt),
    firstSeenAt: new Date().toISOString(),
    sourceId: source.id,
    sourceName: source.name,
    attribution: source.attribution,
    attributionUrl: source.attributionUrl,
    tags: tags.map(plainText).filter(Boolean).slice(0, 20),
    status: "new",
  };
}

async function getText(url) {
  const response = await fetch(url, {
    headers: { "user-agent": "JobScout-Personal/0.1 (+private job-search organizer)" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    redirect: "error",
  });
  if (!response.ok) {throw new Error("Source returned HTTP " + response.status);}
  const declaredSize = Number(response.headers.get("content-length") || 0);
  if (declaredSize > MAX_FEED_BYTES) {throw new Error("Feed exceeds the 8 MB size limit");}
  const body = await response.text();
  if (Buffer.byteLength(body) > MAX_FEED_BYTES) {throw new Error("Feed exceeds the 8 MB size limit");}
  return body;
}

function parseRss(source, payload) {
  const feed = parser.parse(payload);
  const feedItems = feed?.rss?.channel?.item || feed?.feed?.entry || [];
  const items = Array.isArray(feedItems) ? feedItems : [feedItems];
  return items.map((item) => {
    const link = item.link?.["@_href"] || item.link || item.guid;
    const categories = item.category ? (Array.isArray(item.category) ? item.category : [item.category]) : [];
    return makeJob({
      source,
      title: item.title,
      company: item.company || item.author?.name || item.author || item.creator || "",
      location: item.location || item.region || "Remote · check eligibility",
      description: item.description || item.summary || item.content,
      url: link,
      postedAt: item.pubDate || item.published || item.updated,
      tags: categories.map(asText),
    });
  }).filter(Boolean);
}

function parseBoardJobs(source, payload) {
  const board = source.board;
  if (board.provider === "greenhouse") {return (payload.jobs || []).map((job) => makeJob({
    source, title: job.title, company: board.company, location: job.location?.name,
    description: job.content, url: job.absolute_url, postedAt: job.first_published,
    tags: (job.departments || []).map((department) => department.name),
  })).filter(Boolean);}
  if (board.provider === "lever") {return (Array.isArray(payload) ? payload : []).map((job) => makeJob({
    source, title: job.text, company: board.company, location: job.categories?.location,
    description: job.descriptionPlain || job.description || (job.lists || []).map((list) => list.content).join(" "),
    url: job.hostedUrl || job.applyUrl, postedAt: job.createdAt,
    tags: [job.categories?.team, job.categories?.commitment, job.workplaceType].filter(Boolean),
  })).filter(Boolean);}
  if (board.provider === "ashby") {return (payload.jobs || []).map((job) => makeJob({
    source, title: job.title, company: board.company, location: job.location,
    description: job.descriptionPlain || job.descriptionHtml, url: job.jobUrl,
    postedAt: job.publishedAt, tags: [job.department, job.team, job.employmentType].filter(Boolean),
  })).filter(Boolean);}
  return [];
}

async function fetchSource(source) {
  const text = await getText(source.url);
  if (source.kind === "rss") {return parseRss(source, text);}
  const payload = JSON.parse(text);
  if (source.id === "remotive") {return (payload.jobs || []).map((item) => makeJob({
    source, title: item.title, company: item.company_name,
    location: item.candidate_required_location || "Remote · check eligibility",
    description: item.description, url: item.url, postedAt: item.publication_date,
    tags: [item.category, item.job_type, item.salary].filter(Boolean),
  })).filter(Boolean);}
  if (source.id === "remote-ok") {return (Array.isArray(payload) ? payload : []).filter((item) => item.id && item.position).map((item) => makeJob({
    source, title: item.position, company: item.company,
    location: item.location || "Remote · check eligibility", description: item.description,
    url: item.url || ("https://remoteok.com/" + item.slug),
    postedAt: item.date || (item.epoch ? Number(item.epoch) * 1000 : null), tags: item.tags || [],
  })).filter(Boolean);}
  if (source.board) {return parseBoardJobs(source, payload);}
  return [];
}

async function fetchBoard(board) {
  const host = board.provider === "greenhouse" ? "boards-api.greenhouse.io"
    : board.provider === "lever" ? "api.lever.co" : "api.ashbyhq.com";
  const path = board.provider === "greenhouse" ? "/v1/boards/" + encodeURIComponent(board.slug) + "/jobs?content=true"
    : board.provider === "lever" ? "/v0/postings/" + encodeURIComponent(board.slug) + "?mode=json"
      : "/posting-api/job-board/" + encodeURIComponent(board.slug);
  const source = {
    id: "board-" + board.id,
    name: board.company + " · " + board.provider,
    kind: "json",
    attribution: board.company,
    attributionUrl: board.careersUrl,
    board,
    url: "https://" + host + path,
  };
  return fetchSource(source);
}

export async function syncJobs() {
  if (activeSync) {return activeSync;}
  activeSync = runSync().finally(() => { activeSync = null; });
  return activeSync;
}

async function runSync() {
  const snapshot = await readStore();
  const activeSources = snapshot.sources.filter((source) => source.enabled);
  const activeBoards = snapshot.boards.filter((board) => board.enabled);
  const tasks = [
    ...activeSources.map((source) => ({ id: source.id, label: source.name, run: () => fetchSource(withProfileQuery(source, snapshot.profile)) })),
    ...activeBoards.map((board) => ({ id: "board-" + board.id, label: board.company, run: () => fetchBoard(board) })),
  ];
  const outcomes = await Promise.all(tasks.map(async (task) => {
    try {
      return { id: task.id, name: task.label, jobs: await task.run(), error: null };
    } catch (error) {
      return { id: task.id, name: task.label, jobs: [], error: error.message };
    }
  }));
  const syncedAt = new Date().toISOString();
  let addedCount = 0;
  let profileFilteredCount = 0;

  await updateStore((store) => {
    const jobsById = new Map(store.jobs.map((job) => [job.id, job]));
    for (const outcome of outcomes) {
      for (const incoming of outcome.jobs) {
        const match = matchJob(incoming, snapshot.profile);
        if (match.band === "low") {
          profileFilteredCount += 1;
          continue;
        }
        incoming.matchBand = match.band;
        incoming.matchReasons = match.reasons;
        incoming.matchGaps = match.gaps;
        incoming.profileOverlaps = match.profileOverlaps;
        incoming.cvOverlaps = match.cvOverlaps;
        const existing = jobsById.get(incoming.id);
        if (existing) {
          existing.title = incoming.title;
          existing.company = incoming.company;
          existing.location = incoming.location;
          existing.description = incoming.description || existing.description;
          existing.postedAt = incoming.postedAt || existing.postedAt;
          existing.lastSeenAt = syncedAt;
          existing.sourceName = incoming.sourceName;
          existing.sourceId = incoming.sourceId;
          existing.attribution = incoming.attribution;
          existing.attributionUrl = incoming.attributionUrl;
          existing.tags = incoming.tags;
          existing.matchBand = incoming.matchBand;
          existing.matchReasons = incoming.matchReasons;
          existing.matchGaps = incoming.matchGaps;
          existing.profileOverlaps = incoming.profileOverlaps;
          existing.cvOverlaps = incoming.cvOverlaps;
        } else {
          incoming.firstSeenAt = syncedAt;
          incoming.lastSeenAt = syncedAt;
          jobsById.set(incoming.id, incoming);
          addedCount += 1;
        }
      }
      const configured = [...store.sources, ...store.boards.map((board) => ({ ...board, id: "board-" + board.id }))]
        .find((item) => item.id === outcome.id);
      if (configured) {
        configured.lastSyncedAt = syncedAt;
        configured.lastError = outcome.error;
        configured.lastResultCount = outcome.jobs.length;
      }
    }
    store.jobs = [...jobsById.values()].filter((job) => job.status !== "new" || matchJob(job, snapshot.profile).band !== "low");
    store.jobs.sort((a, b) => profileScore(b, snapshot.profile) - profileScore(a, snapshot.profile) || (b.postedAt || b.firstSeenAt).localeCompare(a.postedAt || a.firstSeenAt));
    store.lastSyncAt = syncedAt;
    store.runs = [{ at: syncedAt, sources: outcomes.map(({ id, name, jobs, error }) => ({ id, name, found: jobs.length, error })) }, ...store.runs].slice(0, 30);
    store.jobs.sort((a, b) => {
      const fitDifference = profileScore(b, snapshot.profile) - profileScore(a, snapshot.profile);
      if (fitDifference) {return fitDifference;}
      return (b.postedAt || b.firstSeenAt).localeCompare(a.postedAt || a.firstSeenAt);
    });
  });

  return {
    syncedAt,
    newCount: addedCount,
    relevantCount: outcomes.reduce((count, outcome) => count + outcome.jobs.filter((job) => matchJob(job, snapshot.profile).band !== "low").length, 0),
    profileFilteredCount,
    sources: outcomes.map(({ id, name, jobs, error }) => ({ id, name, found: jobs.length, error })),
  };
}
