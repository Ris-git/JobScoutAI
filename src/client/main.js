const state = { profile: {}, jobs: [], sources: [], boards: [], runs: [], matches: {} };
const $ = (selector) => document.querySelector(selector);
const list = (value) => value.split(",").map((item) => item.trim()).filter(Boolean);
const escapeHtml = (value = "") => String(value).replaceAll(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
function decodeFeedText(value = "") {
  const named = { amp: "&", apos: "'", bull: "•", gt: ">", ldquo: "“", lsquo: "‘", lt: "<", mdash: "—", nbsp: " ", ndash: "–", quot: '"', rdquo: "”", rsquo: "’" };
  let text = String(value);
  for (let pass = 0; pass < 2; pass += 1) {
    text = text.replaceAll(/&(#(?:x[\da-f]+|\d+)|[a-z]+);/gi, (entity, key) => {
      if (key[0] !== "#") {return named[key.toLowerCase()] ?? entity;}
      const point = key[1].toLowerCase() === "x" ? Number.parseInt(key.slice(2), 16) : Number.parseInt(key.slice(1), 10);
      return Number.isInteger(point) && point > 0 && point <= 1_114_111 ? String.fromCodePoint(point) : "";
    });
  }
  return text.replaceAll(/\r\n?/g, "\n").replaceAll(/\n{3,}/g, "\n\n").trim();
}

function displayCompany(job) {
  if (job.company && !/^company not listed$/i.test(job.company)) {return decodeFeedText(job.company);}
  return decodeFeedText(job.title.match(/\bat\s+(.+)$/i)?.[1] || job.description.match(/(?:company|employer|entity)\s*:\s*([^;\n]+)/i)?.[1] || "Company not listed");
}

const relativeDate = (value) => {
  if (!value) {return "Date not listed";}
  const days = Math.floor((Date.now() - new Date(value).getTime()) / 86_400_000);
  return days <= 0 ? "Today" : days === 1 ? "Yesterday" : days + " days ago";
};
let currentView = "discover";
let toastTimer;

async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (typeof options.body === "string" && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const response = await fetch(path, {
    ...options,
    headers,
  });
  const result = response.status === 204 ? {} : await response.json();
  if (!response.ok) {throw new Error(result.error || "Request failed.");}
  return result;
}

function toast(message) {
  const element = $("#toast");
  element.textContent = message;
  element.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.classList.remove("show"), 2600);
}

function getVisibleJobs() {
  const query = $("#search-filter").value.trim().toLowerCase();
  const fit = $("#fit-filter").value;
  return state.jobs.filter((job) => {
    if (currentView === "discover" && ["dismissed", "applied"].includes(job.status)) {return false;}
    if (currentView === "saved" && job.status !== "saved") {return false;}
    if (currentView === "applied" && job.status !== "applied") {return false;}
    const band = state.matches[job.id]?.band || "possible";
    if (fit === "relevant" && band === "low") {return false;}
    if (fit !== "all" && fit !== "relevant" && band !== fit) {return false;}
    const text = [job.title, job.company, job.location, job.description, ...(job.tags || [])].join(" ").toLowerCase();
    return !query || text.includes(query);
  });
}

function descriptionPreview(value, limit = 220) {
  const text = decodeFeedText(value).replaceAll(/\s+/g, " ").trim();
  if (text.length <= limit) {return text || "No description was provided by this source.";}
  const cut = text.slice(0, limit);
  const wordBoundary = cut.lastIndexOf(" ");
  return cut.slice(0, wordBoundary > limit * 0.7 ? wordBoundary : limit).trimEnd() + "…";
}

function renderJob(job) {
  const match = state.matches[job.id] || { band: "possible", reasons: [], gaps: [] };
  const isSaved = job.status === "saved";
  const evidence = match.overlaps?.length ? `<span class="fit-item">Matches ${escapeHtml(match.overlaps.slice(0, 3).join(" · "))}</span>` : "";
  const signal = match.band === "strong" ? "Strong fit" : match.band === "low" ? "Low fit" : "Worth a look";
  const statusLabel = job.status === "applied" ? "Applied" : job.status === "dismissed" ? "Dismissed" : "";
  return `<article class="job-card" data-job="${escapeHtml(job.id)}">
    <div class="company-mark">${escapeHtml(displayCompany(job).slice(0, 1).toUpperCase())}</div>
    <div class="job-main"><div class="job-topline"><h3 class="job-title"><button class="job-title-button" data-action="details">${escapeHtml(job.title)}</button></h3><span class="source-tag">${escapeHtml(job.sourceName || "Job listing")}</span></div>
      <div class="job-meta"><strong>${escapeHtml(displayCompany(job))}</strong><span>·</span><span>${escapeHtml(decodeFeedText(job.location))}</span><span>·</span><span>${escapeHtml(relativeDate(job.postedAt))}</span></div>
      <p class="job-summary">${escapeHtml(descriptionPreview(job.description))}</p>
      <div class="fit-row"><span class="fit-badge ${escapeHtml(match.band)}">${signal}</span>${evidence}<button class="fit-explain" data-action="details">Why this fit?</button></div>
    </div>
    <div class="job-actions"><button class="save-button ${isSaved ? "saved" : ""}" data-action="save">${isSaved ? "♥ Saved" : "♡ Save"}</button><button class="more-button" aria-label="More actions" data-action="menu">···</button><a class="card-link" href="${escapeHtml(job.url)}" target="_blank" rel="noopener noreferrer">View posting ↗</a>${statusLabel ? `<span class="job-status">${statusLabel}</span>` : ""}</div>
  </article>`;
}

function renderSources() {
  const colors = ["", "purple", "blue", "orange"];
  const cards = [...state.sources, ...state.boards.map((board) => ({ ...board, id: "board-" + board.id, name: board.company + " · " + board.provider, kind: "company board", attributionUrl: board.careersUrl }))];
  $("#source-grid").innerHTML = cards.map((source, index) => `<article class="source-card"><div class="source-logo ${colors[index % colors.length]}">${escapeHtml(source.name.split(/[ ·]/)[0].slice(0, 2).toUpperCase())}</div><div class="source-copy"><h3>${escapeHtml(source.name)}</h3><p>${escapeHtml(source.attribution || source.kind)} · ${escapeHtml(source.kind)}</p><a class="source-link" href="${escapeHtml(source.attributionUrl || "#")}" target="_blank" rel="noopener noreferrer">View source ↗</a><div class="source-status">${source.lastError ? `<span class="source-error">${escapeHtml(source.lastError)}</span>` : source.lastSyncedAt ? "Last checked " + escapeHtml(relativeDate(source.lastSyncedAt)) : "Not checked yet"}</div></div><input class="source-toggle" type="checkbox" aria-label="Enable ${escapeHtml(source.name)}" data-source="${escapeHtml(source.id)}" ${source.enabled ? "checked" : ""} /></article>`).join("");
  $("#board-list").innerHTML = state.boards.map((board) => `<div class="board-row"><span><strong>${escapeHtml(board.company)}</strong> · ${escapeHtml(board.provider)} / ${escapeHtml(board.slug)}</span><span>${board.enabled ? "Enabled" : "Paused"}</span></div>`).join("");
}

function render() {
  const bandOrder = { strong: 0, possible: 1, low: 2 };
  const visible = getVisibleJobs().sort((a, b) => (bandOrder[state.matches[a.id]?.band] ?? 1) - (bandOrder[state.matches[b.id]?.band] ?? 1) || (b.postedAt || b.firstSeenAt || "").localeCompare(a.postedAt || a.firstSeenAt || ""));
  const relevantNewCount = state.jobs.filter((job) => job.status === "new" && state.matches[job.id]?.band !== "low").length;
  $("#job-list").innerHTML = visible.map(renderJob).join("");
  $("#empty-state").classList.toggle("hidden", visible.length > 0);
  $("#heading-count").textContent = String(visible.length);
  $("#result-count").textContent = `Showing ${visible.length} ${visible.length === 1 ? "opportunity" : "opportunities"}`;
  $("#new-count").textContent = String(relevantNewCount);
  $("#stat-new").innerHTML = `${relevantNewCount} <span>to review</span>`;
  $("#stat-fits").innerHTML = `${state.jobs.filter((job) => state.matches[job.id]?.band === "strong" && job.status !== "dismissed").length} <span>to review</span>`;
  $("#stat-focus").textContent = state.profile.level || "Early career";
  $("#stat-location").textContent = [state.profile.location, state.profile.workMode].filter(Boolean).join(" · ") || "Set location preferences";
  $("#sidebar-name").textContent = state.profile.name || "Your profile";
  $("#avatar-initials").textContent = (state.profile.name || "JS").split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  $("#sidebar-target").textContent = (state.profile.roles || []).slice(0, 2).join(" · ") || "Add target roles";
  $("#breadcrumb-view").textContent = currentView[0].toUpperCase() + currentView.slice(1);
  $("#list-title").firstChild.textContent = currentView === "discover" ? "Your opportunities " : currentView === "saved" ? "Saved opportunities " : "Applied opportunities ";
  $("#list-subtitle").textContent = currentView === "discover" ? "A focused shortlist from the sources you chose." : "Your decisions stay here for easy follow-up.";
  $("#hero").classList.toggle("hidden", currentView !== "discover");
  $(".stats-row").classList.toggle("hidden", currentView !== "discover");
  $("#discover-view").classList.toggle("hidden", currentView === "sources");
  $("#sources-view").classList.toggle("hidden", currentView !== "sources");
  document.querySelectorAll(".nav-item").forEach((item) => item.classList.toggle("active", item.dataset.view === currentView));
  const lastRun = state.lastSyncAt ? `Checked ${relativeDate(state.lastSyncAt)}` : "Not searched yet";
  $(".last-run").innerHTML = `<span class="status-dot"></span>${lastRun}`;
  renderSources();
}

async function refresh() {
  const data = await api("/api/state");
  Object.assign(state, data);
  render();
}

function openProfile() {
  const form = $("#profile-form");
  form.elements.name.value = state.profile.name || "";
  form.elements.roles.value = (state.profile.roles || []).join(", ");
  form.elements.level.value = state.profile.level || "Entry level";
  form.elements.location.value = state.profile.location || "";
  form.elements.workMode.value = state.profile.workMode || "";
  form.elements.skills.value = (state.profile.skills || []).join(", ");
  form.elements.dealbreakers.value = (state.profile.dealbreakers || []).join(", ");
  form.elements.cvText.value = state.profile.cvText || "";
  $("#cv-status").textContent = state.profile.cvFileName ? `Loaded: ${state.profile.cvFileName}` : "";
  $("#profile-dialog").showModal();
}

function showDetails(job) {
  const match = state.matches[job.id] || { reasons: [], gaps: [] };
  const bullets = [...match.reasons.map((text) => `<div class="evidence-item"><span>✓</span>${escapeHtml(text)}</div>`), ...match.gaps.map((text) => `<div class="evidence-item"><span>!</span>${escapeHtml(text)}</div>`)].join("");
  $("#detail-content").innerHTML = `<div class="modal-head"><div><div class="section-kicker">${escapeHtml(job.sourceName || "JOB LISTING")}</div><h2>${escapeHtml(job.title)}</h2><p>${escapeHtml(displayCompany(job))} · ${escapeHtml(decodeFeedText(job.location))}</p></div><button class="icon-button close-modal" aria-label="Close">×</button></div><section class="detail-section"><h4>Why this may fit</h4><div class="evidence-list">${bullets || "Add target roles or skills to see profile overlap."}</div></section><section class="detail-section"><h4>Listing details</h4><p>${escapeHtml(decodeFeedText(job.description || "No description was provided."))}</p></section><div class="detail-actions"><button class="button button-outline" data-detail-action="draft">Prepare a message</button><button class="button button-outline" data-detail-action="applied">Mark applied</button><button class="button button-dark" data-detail-action="open">Open original posting ↗</button></div><section class="draft-panel hidden" id="draft-panel"><h4>Editable starter message</h4><textarea rows="7" aria-label="Editable application message"></textarea><p>Template only. Review every detail and edit it before use.</p></section>`;
  $("#detail-dialog").dataset.jobId = job.id;
  $("#detail-dialog").showModal();
}

document.querySelectorAll(".nav-item").forEach((item) => item.addEventListener("click", () => { currentView = item.dataset.view; render(); }));
$("#search-filter").addEventListener("input", render);
$("#fit-filter").addEventListener("change", render);
$("#run-search").addEventListener("click", async () => {
  const button = $("#run-search");
  button.disabled = true;
  button.querySelector("span").textContent = "Searching…";
  try {
    // The server reads the persisted CV and preferences; never send CV text back through the browser request.
    const result = await api("/api/sync", { method: "POST", body: "{}" });
    await refresh();
    const errors = result.sources.filter((source) => source.error).length;
    const filtered = result.profileFilteredCount || 0;
    toast(`${result.relevantCount || 0} profile matches${result.newCount ? ` · ${result.newCount} new` : ""}${filtered ? ` · filtered ${filtered} low-fit listing${filtered === 1 ? "" : "s"}` : ""}${errors ? ` · ${errors} source issue${errors === 1 ? "" : "s"}` : ""}`);
  } catch (error) { toast(error.message); }
  finally { button.disabled = false; button.querySelector("span").textContent = "Run search"; }
});

$("#profile-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  try {
    await api("/api/profile", { method: "PATCH", body: JSON.stringify({ name: form.elements.name.value, roles: list(form.elements.roles.value), level: form.elements.level.value, location: form.elements.location.value, workMode: form.elements.workMode.value, skills: list(form.elements.skills.value), dealbreakers: list(form.elements.dealbreakers.value), cvText: form.elements.cvText.value }) });
    $("#profile-dialog").close(); await refresh(); toast("Profile saved.");
  } catch (error) { toast(error.message); }
});

$("#cv-file").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  if (!file) {return;}
  $("#cv-status").textContent = "Extracting text locally…";
  try {
    const result = await api("/api/profile/cv", { method: "POST", body: file, headers: { "content-type": file.type || "application/octet-stream", "x-file-name": encodeURIComponent(file.name) } });
    $("#profile-form").elements.cvText.value = result.cvText;
    $("#cv-status").textContent = `${result.fileName} · ${result.characters.toLocaleString()} characters extracted`;
  } catch (error) { $("#cv-status").textContent = error.message; }
});

$("#clear-profile").addEventListener("click", async () => {
  const form = $("#profile-form");
  form.reset();
  $("#cv-status").textContent = "";
  form.elements.name.value = ""; form.elements.roles.value = ""; form.elements.level.value = "Entry level"; form.elements.location.value = ""; form.elements.workMode.value = ""; form.elements.skills.value = ""; form.elements.dealbreakers.value = ""; form.elements.cvText.value = "";
  try { await api("/api/profile", { method: "PATCH", body: JSON.stringify({}) }); await refresh(); toast("Profile cleared."); }
  catch (error) { toast(error.message); }
});

$("#job-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const description = `${form.elements.experience.value !== "unknown" ? `Experience level: ${form.elements.experience.selectedOptions[0].text}. ` : ""}${form.elements.description.value}`;
  try {
    await api("/api/jobs", { method: "POST", body: JSON.stringify({ title: form.elements.title.value, company: form.elements.company.value, location: form.elements.location.value, url: form.elements.url.value, source: form.elements.source.value, experienceLevel: form.elements.experience.value, description }) });
    $("#job-dialog").close(); form.reset(); currentView = "discover"; await refresh(); toast("Opportunity added.");
  } catch (error) { toast(error.message); }
});

$("#board-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  try {
    await api("/api/boards", { method: "POST", body: JSON.stringify({ provider: form.elements.provider.value, slug: form.elements.slug.value, company: form.elements.company.value, careersUrl: form.elements.careersUrl.value }) });
    form.reset(); await refresh(); toast("Company board added.");
  } catch (error) { toast(error.message); }
});

document.addEventListener("change", (event) => { void handleSourceChange(event); });

async function handleSourceChange(event) {
  if (!event.target.matches("[data-source]")) {return;}
  try { await api(`/api/sources/${encodeURIComponent(event.target.dataset.source)}`, { method: "PATCH", body: JSON.stringify({ enabled: event.target.checked }) }); await refresh(); }
  catch (error) { toast(error.message); }
}

document.addEventListener("click", (event) => { void handleClick(event); });

async function handleClick(event) {
  const action = event.target.closest("[data-action]");
  if (action) {
    const card = action.closest("[data-job]");
    const job = state.jobs.find((item) => item.id === card?.dataset.job);
    if (!job) {return;}
    if (action.dataset.action === "details") {showDetails(job);}
    else if (action.dataset.action === "save") {
      try { await api(`/api/jobs/${encodeURIComponent(job.id)}`, { method: "PATCH", body: JSON.stringify({ status: job.status === "saved" ? "new" : "saved" }) }); await refresh(); }
      catch (error) { toast(error.message); }
    } else if (action.dataset.action === "menu") {
      const nextStatus = job.status === "dismissed" ? "new" : "dismissed";
      try { await api(`/api/jobs/${encodeURIComponent(job.id)}`, { method: "PATCH", body: JSON.stringify({ status: nextStatus }) }); await refresh(); toast(nextStatus === "dismissed" ? "Opportunity dismissed." : "Opportunity restored."); }
      catch (error) { toast(error.message); }
    }
  }
  if (event.target.closest(".close-modal")) {$("#detail-dialog").close();}
  const detailAction = event.target.closest("[data-detail-action]");
  if (detailAction) {
    const job = state.jobs.find((item) => item.id === $("#detail-dialog").dataset.jobId);
    if (!job) {return;}
    if (detailAction.dataset.detailAction === "open") {window.open(job.url, "_blank", "noopener,noreferrer");}
    if (detailAction.dataset.detailAction === "applied") {
      try {
        await api(`/api/jobs/${encodeURIComponent(job.id)}`, { method: "PATCH", body: JSON.stringify({ status: "applied" }) });
        $("#detail-dialog").close(); await refresh(); toast("Marked as applied.");
      } catch (error) { toast(error.message); }
    }
    if (detailAction.dataset.detailAction === "draft") {
      try {
        const result = await api(`/api/drafts/${encodeURIComponent(job.id)}`, { method: "POST", body: "{}" });
        const panel = $("#draft-panel"); panel.classList.remove("hidden"); panel.querySelector("textarea").value = result.draft;
      } catch (error) { toast(error.message); }
    }
  }
}

$("#open-profile").addEventListener("click", openProfile);
$("#open-preferences").addEventListener("click", openProfile);
$("#cta-profile").addEventListener("click", openProfile);
["#empty-add", "#add-job-footer", "#source-add-job"].forEach((selector) => $(selector).addEventListener("click", () => $("#job-dialog").showModal()));
$("#mobile-menu").addEventListener("click", () => document.querySelector(".sidebar").classList.toggle("open"));

try {
  await refresh();
} catch {
  toast("Could not load JobScout. Check that the local server is running.");
}
