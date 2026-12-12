import { createServer } from "node:http";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { lookup } from "node:dns/promises";
import { readFile } from "node:fs/promises";
import { isIP } from "node:net";
import { extname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PDFParse } from "pdf-parse";
import { draftApplicationNote, matchJob } from "./matching.js";
import { syncJobs } from "./feeds.js";
import { readStore, updateStore } from "./store.js";

const root = resolve(fileURLToPath(new URL("../../", import.meta.url)));
const host = process.env.HOST || "127.0.0.1";
const port = Number(process.env.PORT || 3000);
const jsonLimit = 1024 * 1024;
const cvLimit = 8 * 1024 * 1024;
const jobPageLimit = 2 * 1024 * 1024;
const JOB_PAGE_TIMEOUT_MS = 12_000;
const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

function sendJson(response, status, payload) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(payload));
}

async function readBody(request, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) {throw Object.assign(new Error("Request body is too large"), { status: 413 });}
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function readJson(request) {
  return readBody(request, jsonLimit).then((buffer) => {
    try {
      return JSON.parse(buffer.toString("utf8"));
    } catch {
      throw Object.assign(new Error("Request body must be valid JSON"), { status: 400 });
    }
  });
}

function cleanString(value, max = 500) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function cleanList(value, maxCount = 20) {
  return Array.isArray(value) ? value.map((item) => cleanString(item, 120)).filter(Boolean).slice(0, maxCount) : [];
}

const autofillFields = ["fullName", "email", "phone", "city", "linkedin", "github", "portfolio"];

function cleanAutofill(value, current = {}) {
  const result = {};
  for (const field of autofillFields) {result[field] = cleanString(value?.[field] ?? current[field], field === "fullName" ? 120 : 300);}
  return result;
}

function extensionCors(response) {
  // This local API uses bearer-token authorization instead of cookies. A wildcard
  // avoids brittle extension-ID checks for unpacked installs; no profile is
  // returned without the high-entropy pairing token below.
  response.setHeader("access-control-allow-origin", "*");
  response.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
  response.setHeader("access-control-allow-headers", "authorization, content-type");
  response.setHeader("access-control-max-age", "600");
}

function extensionAuthError(request, store) {
  if (!store.extensionTokenHash) {return "No active pairing key. Create one in JobScout → Profile & CV → Chrome autofill.";}
  const token = String(request.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) {return "Paste the active JobScout pairing key into the extension.";}
  const received = Buffer.from(createHash("sha256").update(token).digest("hex"));
  const expected = Buffer.from(store.extensionTokenHash);
  return received.length === expected.length && timingSafeEqual(received, expected)
    ? ""
    : "This key does not match JobScout’s active key. Create a new key in JobScout and paste that latest key here; new keys replace older ones.";
}

function extensionProfile(profile) {
  return {
    name: profile.name || "",
    roles: profile.roles || [],
    level: profile.level || "",
    location: profile.location || "",
    workMode: profile.workMode || "",
    skills: profile.skills || [],
    autofill: cleanAutofill(profile.autofill),
  };
}

function validListingUrl(value) {
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.toString() : "";
  } catch {
    return "";
  }
}

function isPrivateAddress(address) {
  const version = isIP(address);
  if (version === 4) {
    const octets = address.split(".").map(Number);
    const [a, b] = octets;
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 0 || b === 168)) || (a === 198 && (b === 18 || b === 19 || b === 51)) ||
      (a === 203 && b === 0) || a >= 224;
  }
  if (version === 6) {
    const normalized = address.toLowerCase();
    return normalized === "::" || normalized === "::1" || normalized.startsWith("fc") || normalized.startsWith("fd") ||
      normalized.startsWith("fe8") || normalized.startsWith("fe9") || normalized.startsWith("fea") || normalized.startsWith("feb") || normalized.startsWith("ff") ||
      normalized.startsWith("::ffff:127.") || normalized.startsWith("::ffff:10.") || normalized.startsWith("::ffff:192.168.");
  }
  return true;
}

async function validatePublicPageUrl(value) {
  const cleanUrl = validListingUrl(value);
  if (!cleanUrl) {throw new Error("Enter a valid http or https job link.");}
  const url = new URL(cleanUrl);
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (url.port && !["80", "443"].includes(url.port)) {throw new Error("Job links must use the standard web ports.");}
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new Error("That address is not a public job page.");
  }
  const literal = isIP(host);
  const addresses = literal ? [{ address: host }] : await lookup(host, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(({ address }) => isPrivateAddress(address))) {
    throw new Error("That address is not a public job page.");
  }
  return url;
}

function decodeHtml(value) {
  const named = { amp: "&", apos: "'", bull: "•", gt: ">", lt: "<", nbsp: " ", ndash: "–", mdash: "—", quot: '"', rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };
  return String(value || "").replaceAll(/&(#(?:x[\da-f]+|\d+)|[a-z]+);/gi, (entity, code) => {
    if (code[0] !== "#") {return named[code.toLowerCase()] ?? entity;}
    const point = code[1].toLowerCase() === "x" ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10);
    return Number.isInteger(point) && point > 0 && point <= 1_114_111 ? String.fromCodePoint(point) : "";
  });
}

function plainPageText(value) {
  return decodeHtml(String(value || "").replaceAll(/<(script|style|noscript)[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replaceAll(/<br\s*\/?>/gi, "\n").replaceAll(/<\/(p|li|h[1-6]|div)\s*>/gi, "\n")
    .replaceAll(/<[^>]+>/g, " ").replaceAll(/[\t\f\v ]+/g, " ").replaceAll(/ *\n */g, "\n").replaceAll(/\n{3,}/g, "\n\n").trim());
}

function readMeta(html, key) {
  for (const [, tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(["'])(.*?)\2/gi)].map(([, name, , value]) => [name.toLowerCase(), value]));
    if ((attrs.property || attrs.name || "").toLowerCase() === key.toLowerCase()) {return decodeHtml(attrs.content || "");}
  }
  return "";
}

function findJobPosting(value) {
  if (Array.isArray(value)) {return value.map(findJobPosting).find(Boolean) || null;}
  if (!value || typeof value !== "object") {return null;}
  const type = Array.isArray(value["@type"]) ? value["@type"] : [value["@type"]];
  if (type.includes("JobPosting")) {return value;}
  for (const nested of Object.values(value)) {const found = findJobPosting(nested); if (found) {return found;}}
  return null;
}

function locationFromPosting(posting) {
  if (String(posting.jobLocationType || "").toUpperCase() === "TELECOMMUTE") {return "Remote";}
  const locations = Array.isArray(posting.jobLocation) ? posting.jobLocation : [posting.jobLocation];
  return locations.map((item) => {
    const address = item?.address || item;
    return [address?.addressLocality, address?.addressRegion, address?.addressCountry?.name || address?.addressCountry].filter(Boolean).join(", ");
  }).filter(Boolean).join(" · ");
}

function summarizeJobDescription(description) {
  const clean = String(description || "").replaceAll(/\s+/g, " ").trim();
  if (!clean) {return "No public job description was available on this page.";}
  const sentences = clean.match(/[^.!?]+[.!?]?/g) || [clean];
  const summary = sentences.slice(0, 2).join(" ").trim();
  return summary.length <= 320 ? summary : summary.slice(0, 317).trimEnd() + "…";
}

function parseJobPage(html, url) {
  const candidates = [];
  for (const [, raw] of html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    try { candidates.push(findJobPosting(JSON.parse(raw.replaceAll(/<!--[\s\S]*?-->/g, "").trim()))); } catch {}
  }
  const posting = candidates.find(Boolean) || {};
  const heading = plainPageText(html.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1] || "");
  const title = plainPageText(posting.title || readMeta(html, "og:title") || readMeta(html, "twitter:title") || heading);
  const description = plainPageText(posting.description || readMeta(html, "og:description") || readMeta(html, "description") || readMeta(html, "twitter:description") || html.match(/<main\b[^>]*>([\s\S]*?)<\/main\s*>/i)?.[1] || html.match(/<article\b[^>]*>([\s\S]*?)<\/article\s*>/i)?.[1] || "").slice(0, 12_000);
  const organization = posting.hiringOrganization;
  const company = plainPageText(typeof organization === "string" ? organization : organization?.name || readMeta(html, "og:site_name") || "");
  return {
    title: title.slice(0, 240),
    company: company.slice(0, 160),
    location: locationFromPosting(posting) || readMeta(html, "job:location") || "",
    description,
    summary: summarizeJobDescription(description),
    canonicalUrl: validListingUrl(posting.url || html.match(/<link\b[^>]*rel\s*=\s*["']canonical["'][^>]*href\s*=\s*(["'])(.*?)\1/i)?.[2] || url.toString()) || url.toString(),
    postedAt: typeof posting.datePosted === "string" ? posting.datePosted : "",
    sourceName: new URL(url).hostname.replace(/^www\./, ""),
    foundStructuredJob: Boolean(posting.title || posting.description || posting.hiringOrganization),
  };
}

async function fetchJobPage(value) {
  let url = await validatePublicPageUrl(value);
  for (let redirectCount = 0; redirectCount <= 4; redirectCount += 1) {
    const response = await fetch(url, {
      headers: { "user-agent": "Mozilla/5.0 (compatible; JobScout/0.1; +personal job-search assistant)", accept: "text/html,application/xhtml+xml" },
      signal: AbortSignal.timeout(JOB_PAGE_TIMEOUT_MS),
      redirect: "manual",
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location || redirectCount === 4) {throw new Error("This job link redirects too many times to read safely.");}
      url = await validatePublicPageUrl(new URL(location, url).toString());
      continue;
    }
    if (response.status === 401 || response.status === 403) {throw new Error(`This site blocks automatic reads (HTTP ${response.status}). Paste the job details below and JobScout will still match them to your profile.`);}
    if (response.status === 404) {throw new Error("This link returned 404. Check that the posting is still available, or enter its details manually.");}
    if (!response.ok) {throw new Error(`The page returned HTTP ${response.status}. You can still enter its details manually.`);}
    if (!(response.headers.get("content-type") || "").toLowerCase().includes("text/html")) {throw new Error("This link does not serve a readable job page.");}
    const declaredSize = Number(response.headers.get("content-length") || 0);
    if (declaredSize > jobPageLimit) {throw new Error("This page is too large to fetch.");}
    const html = await response.text();
    if (Buffer.byteLength(html) > jobPageLimit) {throw new Error("This page is too large to fetch.");}
    const job = parseJobPage(html, url);
    if (!job.title && !job.description) {throw new Error("The page loaded, but it did not expose readable job details. Paste the job title and description manually.");}
    return job;
  }
  throw new Error("Could not follow this job link.");
}

async function uploadCv(request, response) {
  const contentType = String(request.headers["content-type"] || "").toLowerCase();
  const fileName = decodeURIComponent(String(request.headers["x-file-name"] || "cv.txt")).slice(0, 160);
  const buffer = await readBody(request, cvLimit);
  if (!buffer.length) {return sendJson(response, 400, { error: "Choose a CV file first." });}
  let cvText = "";

  if (contentType.includes("application/pdf") || fileName.toLowerCase().endsWith(".pdf")) {
    const pdf = new PDFParse({ data: new Uint8Array(buffer) });
    try {
      const extracted = await pdf.getText();
      cvText = extracted.text;
    } finally {
      await pdf.destroy();
    }
  } else if (contentType.startsWith("text/") || /\.(txt|md)$/i.test(fileName)) {
    cvText = buffer.toString("utf8");
  } else {
    return sendJson(response, 415, { error: "Upload a PDF, TXT, or Markdown CV." });
  }

  cvText = cvText.replaceAll(String.fromCodePoint(0), "").trim().slice(0, 60_000);
  if (cvText.length < 80) {return sendJson(response, 422, { error: "Could not extract enough text. For a scanned PDF, paste the CV text into your profile." });}
  await updateStore((store) => {
    store.profile.cvText = cvText;
    store.profile.cvFileName = fileName;
  });
  return sendJson(response, 200, { fileName, characters: cvText.length, cvText });
}

async function handleApi(request, response, pathname) {
  if (pathname.startsWith("/api/extension/")) {
    if (request.method === "OPTIONS") {
      extensionCors(response);
      response.writeHead(204); response.end(); return;
    }
    if (request.method === "POST" && pathname === "/api/extension/pair") {
      const hostHeader = String(request.headers.host || "").toLowerCase();
      const origin = String(request.headers.origin || "");
      if (!((hostHeader === "127.0.0.1:3000" && origin === "http://127.0.0.1:3000") || (hostHeader === "localhost:3000" && origin === "http://localhost:3000"))) {
        return sendJson(response, 403, { error: "Open JobScout locally to create a pairing key." });
      }
      const token = randomBytes(32).toString("hex");
      await updateStore((store) => {store.extensionTokenHash = createHash("sha256").update(token).digest("hex");});
      return sendJson(response, 200, { token });
    }
    if (request.method === "DELETE" && pathname === "/api/extension/pair") {
      const hostHeader = String(request.headers.host || "").toLowerCase();
      const origin = String(request.headers.origin || "");
      if (!((hostHeader === "127.0.0.1:3000" && origin === "http://127.0.0.1:3000") || (hostHeader === "localhost:3000" && origin === "http://localhost:3000"))) {
        return sendJson(response, 403, { error: "Open JobScout locally to revoke the pairing key." });
      }
      await updateStore((store) => {store.extensionTokenHash = "";});
      return sendJson(response, 200, { connected: false });
    }
    extensionCors(response);
    const store = await readStore();
    const authError = extensionAuthError(request, store);
    if (authError) {return sendJson(response, 401, { error: authError });}
    if (request.method === "GET" && pathname === "/api/extension/profile") {
      return sendJson(response, 200, { profile: extensionProfile(store.profile) });
    }
    if (request.method === "POST" && pathname === "/api/extension/match") {
      const body = await readJson(request);
      const job = {
        title: cleanString(body.title, 300), company: cleanString(body.company, 200),
        location: cleanString(body.location, 200), description: cleanString(body.description, 12_000),
        url: validListingUrl(cleanString(body.url, 2000)),
      };
      if (!job.title && !job.description) {return sendJson(response, 422, { error: "Could not read a job title or description from this page." });}
      const fit = matchJob(job, store.profile);
      return sendJson(response, 200, { job, fit });
    }
    return sendJson(response, 404, { error: "Unknown extension endpoint." });
  }

  if (request.method === "GET" && pathname === "/api/state") {
    const store = await readStore();
    const matches = Object.fromEntries(store.jobs.map((job) => [job.id, matchJob(job, store.profile)]));
    return sendJson(response, 200, { ...store, matches });
  }

  if (request.method === "POST" && pathname === "/api/sync") {
    return sendJson(response, 200, await syncJobs());
  }

  if (request.method === "PATCH" && pathname === "/api/profile") {
    const body = await readJson(request);
    await updateStore((store) => {
      store.profile = {
        ...store.profile,
        name: cleanString(body.name, 100),
        roles: cleanList(body.roles, 10),
        level: cleanString(body.level, 60) || "Entry level",
        location: cleanString(body.location, 120),
        workMode: cleanString(body.workMode, 100),
        skills: cleanList(body.skills, 40),
        dealbreakers: cleanList(body.dealbreakers, 20),
        cvText: cleanString(body.cvText, 60_000),
        autofill: cleanAutofill(body.autofill, store.profile.autofill),
      };
      if (body.clearCv) {store.profile.cvFileName = "";}
    });
    return sendJson(response, 200, (await readStore()).profile);
  }

  if (request.method === "POST" && pathname === "/api/profile/cv") {return uploadCv(request, response);}

  if (request.method === "POST" && pathname === "/api/jobs/preview") {
    const body = await readJson(request);
    const url = validListingUrl(cleanString(body.url, 2000));
    if (!url) {return sendJson(response, 400, { error: "Enter a valid http or https job link." });}
    try {
      const job = await fetchJobPage(url);
      const store = await readStore();
      return sendJson(response, 200, { job, fit: matchJob(job, store.profile) });
    } catch (error) {
      return sendJson(response, 422, { error: error.message || "Could not read this public job page. You can still enter its details manually." });
    }
  }

  if (request.method === "POST" && pathname === "/api/applications") {
    const body = await readJson(request);
    const title = cleanString(body.title, 240);
    const company = cleanString(body.company, 160);
    const providedUrl = cleanString(body.url, 2000);
    const url = validListingUrl(providedUrl);
    const allowedStages = new Set(["applied", "replied", "interview", "offer", "closed"]);
    const applicationStage = cleanString(body.applicationStage, 30) || "applied";
    if (!title || !company) {return sendJson(response, 400, { error: "Job title and company are required." });}
    if (providedUrl && !url) {return sendJson(response, 400, { error: "Enter a valid HTTP(S) job link, or leave it blank." });}
    if (!allowedStages.has(applicationStage)) {return sendJson(response, 400, { error: "Choose a valid application stage." });}
    const now = new Date().toISOString();
    const job = {
      id: "manual-" + randomUUID(),
      title,
      company,
      location: cleanString(body.location, 180) || "Location not listed",
      description: "",
      summary: "",
      url,
      postedAt: null,
      firstSeenAt: now,
      lastSeenAt: now,
      sourceId: "manual-application",
      sourceName: "Manual application",
      attribution: "Manual application",
      attributionUrl: url,
      tags: [],
      status: "applied",
      applicationStage,
      applicationNote: cleanString(body.applicationNote, 1200),
      appliedAt: now,
      applicationStageUpdatedAt: now,
      updatedAt: now,
    };
    await updateStore((store) => {store.jobs.unshift(job);});
    return sendJson(response, 201, job);
  }

  if (request.method === "POST" && pathname === "/api/jobs") {
    const body = await readJson(request);
    const title = cleanString(body.title, 240);
    const company = cleanString(body.company, 160);
    const url = validListingUrl(cleanString(body.url, 2000));
    if (!title || !company || !url) {return sendJson(response, 400, { error: "Title, company, and a valid HTTP(S) posting URL are required." });}
    const job = {
      id: "manual-" + randomUUID(),
      title,
      company,
      location: cleanString(body.location, 180) || "Location not listed",
      description: cleanString(body.description, 12_000),
      summary: cleanString(body.summary, 400),
      experienceLevel: cleanString(body.experienceLevel, 30) || "unknown",
      url,
      postedAt: null,
      firstSeenAt: new Date().toISOString(),
      lastSeenAt: new Date().toISOString(),
      sourceId: "manual",
      sourceName: cleanString(body.source, 100) || "Manual link",
      attribution: cleanString(body.source, 100) || "Manual link",
      attributionUrl: url,
      tags: [],
      status: "new",
    };
    await updateStore((store) => { store.jobs.unshift(job); });
    return sendJson(response, 201, job);
  }

  if (request.method === "PATCH" && pathname.startsWith("/api/jobs/")) {
    const id = decodeURIComponent(pathname.slice("/api/jobs/".length));
    const body = await readJson(request);
    const allowedStatuses = new Set(["new", "saved", "dismissed", "applied"]);
    const allowedStages = new Set(["applied", "replied", "interview", "offer", "closed"]);
    if (body.status !== undefined && !allowedStatuses.has(body.status)) {return sendJson(response, 400, { error: "Status must be new, saved, dismissed, or applied." });}
    if (body.applicationStage !== undefined && !allowedStages.has(body.applicationStage)) {return sendJson(response, 400, { error: "Choose a valid application stage." });}
    if (body.status === undefined && body.applicationStage === undefined && body.applicationNote === undefined) {return sendJson(response, 400, { error: "Provide a job status, application stage, or note." });}
    let updated = null;
    await updateStore((store) => {
      const job = store.jobs.find((item) => item.id === id);
      if (job) {
        const now = new Date().toISOString();
        if (body.status !== undefined) {
          job.status = body.status;
          if (body.status === "applied" && !job.applicationStage) {
            job.applicationStage = "applied";
            job.appliedAt = job.appliedAt || now;
            job.applicationStageUpdatedAt = now;
          }
        }
        if (body.applicationStage !== undefined) {
          if (job.applicationStage !== body.applicationStage || !job.applicationStage) {job.applicationStageUpdatedAt = now;}
          job.applicationStage = body.applicationStage;
          job.status = "applied";
          job.appliedAt = job.appliedAt || now;
        }
        if (body.applicationNote !== undefined) {job.applicationNote = cleanString(body.applicationNote, 1200);}
        job.updatedAt = now;
        updated = job;
      }
    });
    return updated ? sendJson(response, 200, updated) : sendJson(response, 404, { error: "Opportunity not found." });
  }

  if (request.method === "POST" && pathname === "/api/boards") {
    const body = await readJson(request);
    const providers = new Set(["greenhouse", "lever", "ashby"]);
    const provider = cleanString(body.provider, 20).toLowerCase();
    const slug = cleanString(body.slug, 100);
    const company = cleanString(body.company, 120);
    const careersUrl = validListingUrl(cleanString(body.careersUrl, 2000));
    if (!providers.has(provider) || !/^[a-zA-Z0-9_-]+$/.test(slug) || !company || !careersUrl) {
      return sendJson(response, 400, { error: "Choose Greenhouse, Lever, or Ashby and provide a board ID, company, and careers URL." });
    }
    const board = { id: provider + ":" + slug, provider, slug, company, careersUrl, enabled: true, lastSyncedAt: null, lastError: null };
    await updateStore((store) => {
      if (store.boards.some((item) => item.id === board.id)) {throw Object.assign(new Error("That board is already configured."), { status: 409 });}
      store.boards.unshift(board);
    });
    return sendJson(response, 201, board);
  }

  if (request.method === "PATCH" && pathname.startsWith("/api/sources/")) {
    const id = decodeURIComponent(pathname.slice("/api/sources/".length));
    const body = await readJson(request);
    let found = false;
    await updateStore((store) => {
      const source = [...store.sources, ...store.boards].find((item) => item.id === id);
      if (source) {
        source.enabled = Boolean(body.enabled);
        found = true;
      }
    });
    return found ? sendJson(response, 200, { id, enabled: Boolean(body.enabled) }) : sendJson(response, 404, { error: "Source not found." });
  }

  if (request.method === "POST" && pathname.startsWith("/api/drafts/")) {
    const id = decodeURIComponent(pathname.slice("/api/drafts/".length));
    const store = await readStore();
    const job = store.jobs.find((item) => item.id === id);
    if (!job) {return sendJson(response, 404, { error: "Opportunity not found." });}
    return sendJson(response, 200, { draft: draftApplicationNote(job, store.profile) });
  }

  return sendJson(response, 404, { error: "API route not found." });
}

async function serveStatic(request, response, pathname) {
  const path = pathname === "/" ? "/index.html" : decodeURIComponent(pathname);
  const filePath = resolve(root, "." + path);
  const relativePath = relative(root, filePath);
  if (relativePath.startsWith("..") || isAbsolute(relativePath)) {
    response.writeHead(403);
    response.end("Forbidden");
    return;
  }
  try {
    const content = await readFile(filePath);
    response.writeHead(200, {
      "content-type": mimeTypes[extname(filePath)] || "application/octet-stream",
      "cache-control": "no-cache",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; script-src 'self'",
    });
    response.end(content);
  } catch (error) {
    response.writeHead(error.code === "ENOENT" ? 404 : 500);
    response.end(error.code === "ENOENT" ? "Not found" : "Unable to read file");
  }
}

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, "http://localhost");
    if (url.pathname.startsWith("/api/")) {await handleApi(request, response, url.pathname);}
    else {await serveStatic(request, response, url.pathname);}
  } catch (error) {
    sendJson(response, error.status || 500, { error: error.status ? error.message : "The request could not be completed." });
  }
});

server.listen(port, host, () => {
  process.stdout.write("JobScout is running at http://" + host + ":" + port + "\n");
  if (process.env.JOBSCOUT_SYNC_ON_START !== "false") {void syncJobs().catch(() => {});}
});

function scheduleNextDailySync() {
  const now = new Date();
  const targetUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 3, 30));
  if (targetUtc <= now) {targetUtc.setUTCDate(targetUtc.getUTCDate() + 1);}
  setTimeout(() => {
    void syncJobs().catch(() => {});
    scheduleNextDailySync();
  }, targetUtc.getTime() - now.getTime()).unref();
}

scheduleNextDailySync();
