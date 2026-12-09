import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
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

function validListingUrl(value) {
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.toString() : "";
  } catch {
    return "";
  }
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
      };
      if (body.clearCv) {store.profile.cvFileName = "";}
    });
    return sendJson(response, 200, (await readStore()).profile);
  }

  if (request.method === "POST" && pathname === "/api/profile/cv") {return uploadCv(request, response);}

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
    const allowed = new Set(["new", "saved", "dismissed", "applied"]);
    if (!allowed.has(body.status)) {return sendJson(response, 400, { error: "Status must be new, saved, dismissed, or applied." });}
    let updated = null;
    await updateStore((store) => {
      const job = store.jobs.find((item) => item.id === id);
      if (job) {
        job.status = body.status;
        job.updatedAt = new Date().toISOString();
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
