const state = { profile: {}, jobs: [], sources: [], boards: [], runs: [], matches: {} };
const applicationStages = [
  { id: "applied", label: "Applied" },
  { id: "replied", label: "Response received" },
  { id: "interview", label: "Interview" },
  { id: "offer", label: "Offer" },
  { id: "closed", label: "Closed" },
];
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

function displayTitle(job) {
  const title = decodeFeedText(job.title);
  const suffix = ` at ${displayCompany(job)}`;
  return title.toLowerCase().endsWith(suffix.toLowerCase()) ? title.slice(0, -suffix.length).trimEnd() : title;
}

const relativeDate = (value) => {
  if (!value) {return "Date not listed";}
  const days = Math.floor((Date.now() - new Date(value).getTime()) / 86_400_000);
  return days <= 0 ? "Today" : days === 1 ? "Yesterday" : days + " days ago";
};
let currentView = "discover";
let toastTimer;
let jobPreviewTimer;
let jobPreviewRequest = 0;
let lastRequestedJobUrl = "";
let autoFilledJobFields = {};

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

function applicationStage(job) {
  if (applicationStages.some((stage) => stage.id === job.applicationStage)) {return job.applicationStage;}
  return job.status === "applied" ? "applied" : "";
}

function renderApplications() {
  const query = $("#search-filter").value.trim().toLowerCase();
  const jobs = state.jobs.filter((job) => applicationStage(job) && (!query || [job.title, job.company, job.location, job.applicationNote].join(" ").toLowerCase().includes(query)));
  $("#application-count").textContent = String(jobs.length);
  $("#application-empty").classList.toggle("hidden", jobs.length > 0);
  $("#application-board").classList.toggle("hidden", jobs.length === 0);
  $("#application-board").innerHTML = applicationStages.map((stage) => {
    const cards = jobs.filter((job) => applicationStage(job) === stage.id).map((job) => {
      const movedAt = job.applicationStageUpdatedAt || job.appliedAt || job.updatedAt;
      const options = applicationStages.map((option) => `<option value="${option.id}" ${option.id === stage.id ? "selected" : ""}>${option.label}</option>`).join("");
      const postingLink = job.url ? `<a href="${escapeHtml(job.url)}" target="_blank" rel="noopener noreferrer" class="application-open" aria-label="Open ${escapeHtml(displayTitle(job))} posting">↗</a>` : `<span class="application-no-link">No link</span>`;
      return `<article class="application-card" draggable="true" data-job="${escapeHtml(job.id)}" data-application-job="${escapeHtml(job.id)}" aria-label="${escapeHtml(displayTitle(job))}, ${stage.label}">
        <div class="application-card-top"><span class="application-company-mark" aria-hidden="true">${escapeHtml(displayCompany(job).slice(0, 1).toUpperCase())}</span><span class="application-moved">Updated ${escapeHtml(relativeDate(movedAt))}</span></div>
        <h3><button class="job-title-button" data-action="details">${escapeHtml(displayTitle(job))}</button></h3>
        <p class="application-company">${escapeHtml(displayCompany(job))} · ${escapeHtml(decodeFeedText(job.location) || "Location not listed")}</p>
        ${job.applicationNote ? `<p class="application-note-preview">${escapeHtml(descriptionPreview(job.applicationNote, 115))}</p>` : ""}
        <div class="application-card-footer"><label class="visually-hidden" for="stage-${escapeHtml(job.id)}">Move ${escapeHtml(displayTitle(job))} to</label><select id="stage-${escapeHtml(job.id)}" class="application-stage-select" data-application-stage="${escapeHtml(job.id)}" aria-label="Move ${escapeHtml(displayTitle(job))} to another stage">${options}</select>${postingLink}</div>
      </article>`;
    }).join("");
    return `<section class="application-column" data-stage="${stage.id}" aria-label="${stage.label} applications"><header><h3>${stage.label}</h3><span>${jobs.filter((job) => applicationStage(job) === stage.id).length}</span></header><div class="application-lane" data-drop-stage="${stage.id}">${cards || `<div class="application-lane-empty">${stage.id === "applied" ? "New applications land here." : "Drop an application here."}</div>`}</div></section>`;
  }).join("");
}

function renderJob(job) {
  const match = state.matches[job.id] || { band: "possible", reasons: [], gaps: [] };
  const isSaved = job.status === "saved";
  const evidence = match.overlaps?.length ? `<span class="fit-item">Matches: ${escapeHtml(match.overlaps.slice(0, 3).join(" · "))}</span>` : "";
  const signal = match.band === "strong" ? "Strong fit" : match.band === "low" ? "Low fit" : "Worth a look";
  const statusLabel = job.status === "applied" ? "Applied" : job.status === "dismissed" ? "Dismissed" : "";
  return `<article class="job-card" data-job="${escapeHtml(job.id)}">
    <div class="company-mark" aria-hidden="true">${escapeHtml(displayCompany(job).slice(0, 1).toUpperCase())}</div>
    <div class="job-main"><div class="job-topline"><h3 class="job-title"><button class="job-title-button" data-action="details">${escapeHtml(displayTitle(job))}</button></h3><span class="source-tag">${escapeHtml(job.sourceName || "Job listing")}</span></div>
      <div class="job-meta"><strong>${escapeHtml(displayCompany(job))}</strong><span aria-hidden="true">·</span><span>${escapeHtml(decodeFeedText(job.location) || "Location not listed")}</span><span aria-hidden="true">·</span><span>${escapeHtml(relativeDate(job.postedAt))}</span></div>
      <p class="job-summary">${escapeHtml(descriptionPreview(job.summary || job.description))}</p>
      <div class="fit-row"><span class="fit-badge ${escapeHtml(match.band)}">${signal}</span>${evidence}<button class="fit-explain" data-action="details">Why it matches</button></div>
    </div>
    <div class="job-actions"><button class="save-button ${isSaved ? "saved" : ""}" data-action="save" aria-pressed="${isSaved}">${isSaved ? "Saved" : "Save"}</button><button class="dismiss-button" aria-label="${job.status === "dismissed" ? "Restore job" : "Dismiss job"}" title="${job.status === "dismissed" ? "Restore job" : "Dismiss job"}" data-action="dismiss"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"></path></svg></button><a class="card-link" href="${escapeHtml(job.url)}" target="_blank" rel="noopener noreferrer">View posting <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M7 17 17 7M8 7h9v9"></path></svg></a>${statusLabel ? `<span class="job-status">${statusLabel}</span>` : ""}</div>
  </article>`;
}

function renderSources() {
  const colors = ["", "purple", "blue", "orange"];
  const cards = [...state.sources, ...state.boards.map((board) => ({ ...board, id: "board-" + board.id, name: board.company + " · " + board.provider, kind: "company board", attributionUrl: board.careersUrl }))];
  $("#source-grid").innerHTML = cards.map((source, index) => `<article class="source-card"><div class="source-logo ${colors[index % colors.length]}" aria-hidden="true">${escapeHtml(source.name.split(/[ ·]/)[0].slice(0, 2).toUpperCase())}</div><div class="source-copy"><h3>${escapeHtml(source.name)}</h3><p>${escapeHtml(source.attribution || source.kind)} · ${escapeHtml(source.kind)}</p><a class="source-link" href="${escapeHtml(source.attributionUrl || "#")}" target="_blank" rel="noopener noreferrer">View source <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M7 17 17 7M8 7h9v9"></path></svg></a><div class="source-status">${source.lastError ? `<span class="source-error">${escapeHtml(source.lastError)}</span>` : source.lastSyncedAt ? "Last checked " + escapeHtml(relativeDate(source.lastSyncedAt)) : "Not checked yet"}</div></div><input class="source-toggle" type="checkbox" aria-label="Enable ${escapeHtml(source.name)}" data-source="${escapeHtml(source.id)}" ${source.enabled ? "checked" : ""} /></article>`).join("");
  $("#board-list").innerHTML = state.boards.map((board) => `<div class="board-row"><span><strong>${escapeHtml(board.company)}</strong> · ${escapeHtml(board.provider)} / ${escapeHtml(board.slug)}</span><span>${board.enabled ? "Enabled" : "Paused"}</span></div>`).join("");
}

function render() {
  const bandOrder = { strong: 0, possible: 1, low: 2 };
  const visible = getVisibleJobs().sort((a, b) => (bandOrder[state.matches[a.id]?.band] ?? 1) - (bandOrder[state.matches[b.id]?.band] ?? 1) || (b.postedAt || b.firstSeenAt || "").localeCompare(a.postedAt || a.firstSeenAt || ""));
  const relevantNewCount = state.jobs.filter((job) => job.status === "new" && state.matches[job.id]?.band !== "low").length;
  $("#application-nav-count").textContent = String(state.jobs.filter((job) => applicationStage(job)).length);
  $("#job-list").innerHTML = visible.map(renderJob).join("");
  renderApplications();
  $("#empty-state").classList.toggle("hidden", visible.length > 0);
  $("#heading-count").textContent = String(visible.length);
  $("#result-count").textContent = `Showing ${visible.length} ${visible.length === 1 ? "opportunity" : "opportunities"}`;
  $("#new-count").textContent = String(relevantNewCount);
  $("#stat-new").innerHTML = `${relevantNewCount} <span>roles</span>`;
  const strongMatches = state.jobs.filter((job) => state.matches[job.id]?.band === "strong" && !["dismissed", "applied"].includes(job.status)).length;
  $("#stat-fits").innerHTML = `${strongMatches} <span>roles</span>`;
  $("#stat-focus").textContent = state.profile.level || "Early career";
  $("#stat-location").textContent = [state.profile.location, state.profile.workMode].filter(Boolean).join(" · ") || "Any location";
  const hasCv = Boolean(state.profile.cvText?.trim());
  const hasPreferences = Boolean((state.profile.roles || []).length || (state.profile.skills || []).length || state.profile.location || state.profile.workMode);
  $("#hero-description").textContent = hasCv && hasPreferences ? "Your CV and preferences are guiding these matches." : hasCv ? "CV added. Add target roles or locations to narrow your matches." : hasPreferences ? "Preferences saved. Add your CV to match roles against your experience." : "Drop your CV or set your preferences to tailor your matches.";
  $("#cv-drop-title").textContent = hasCv ? "CV added" : "Drop your CV here";
  $("#cv-drop-status").textContent = hasCv ? (state.profile.cvFileName || "CV text saved") : "PDF, TXT, or Markdown";
  $("#discover-upload-cv").textContent = hasCv ? "Replace CV" : "Choose file";
  $("#cv-dropzone").classList.toggle("has-cv", hasCv);
  $("#sidebar-name").textContent = state.profile.name || "Your profile";
  $("#avatar-initials").textContent = (state.profile.name || "JS").split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  $("#sidebar-target").textContent = (state.profile.roles || []).slice(0, 2).join(" · ") || "Add target roles";
  $("#breadcrumb-view").textContent = currentView[0].toUpperCase() + currentView.slice(1);
  $("#list-title").firstChild.textContent = currentView === "discover" ? "Matched roles " : currentView === "saved" ? "Saved roles " : "Applied roles ";
  $("#list-subtitle").textContent = currentView === "discover" ? "Ranked against your profile and selected sources." : currentView === "saved" ? "Roles you saved for another look." : "Roles you marked as applied.";
  $("#empty-state h3").textContent = currentView === "saved" ? "No saved roles yet" : currentView === "applied" ? "No applications tracked yet" : "No roles match this view";
  $("#empty-state p").textContent = currentView === "saved" ? "Save a role from Discover to keep it here." : currentView === "applied" ? "Mark a role as applied from its details to track it here." : "Change the fit filter or search terms, or add a role you found elsewhere.";
  $("#hero").classList.toggle("hidden", currentView !== "discover");
  $(".stats-row").classList.toggle("hidden", currentView !== "discover");
  $("#discover-view").classList.toggle("hidden", currentView !== "discover" && currentView !== "saved");
  $("#applied-view").classList.toggle("hidden", currentView !== "applied");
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
  const autofill = state.profile.autofill || {};
  form.elements.autofillFullName.value = autofill.fullName || state.profile.name || "";
  form.elements.autofillEmail.value = autofill.email || "";
  form.elements.autofillPhone.value = autofill.phone || "";
  form.elements.autofillCity.value = autofill.city || state.profile.location || "";
  form.elements.autofillLinkedin.value = autofill.linkedin || "";
  form.elements.autofillGithub.value = autofill.github || "";
  form.elements.autofillPortfolio.value = autofill.portfolio || "";
  $("#cv-status").textContent = state.profile.cvFileName ? `Loaded: ${state.profile.cvFileName}` : "";
  $("#profile-dialog").showModal();
}

function showDetails(job) {
  const match = state.matches[job.id] || { reasons: [], gaps: [] };
  const bullets = [...match.reasons.map((text) => `<div class="evidence-item"><span>✓</span>${escapeHtml(text)}</div>`), ...match.gaps.map((text) => `<div class="evidence-item"><span>!</span>${escapeHtml(text)}</div>`)].join("");
  const stage = applicationStage(job);
  const stageOptions = applicationStages.map((item) => `<option value="${item.id}" ${item.id === stage ? "selected" : ""}>${item.label}</option>`).join("");
  const tracking = stage ? `<section class="detail-section tracking-editor"><h4>Application tracking</h4><label class="field">Stage<select id="detail-application-stage">${stageOptions}</select></label><label class="field">Notes <span class="field-hint">Optional: contact, next step, or follow-up date</span><textarea id="detail-application-note" rows="3" maxlength="1200" placeholder="e.g. Recruiter emailed; follow up next Tuesday">${escapeHtml(job.applicationNote || "")}</textarea></label><button class="button button-outline" data-detail-action="save-tracking">Save tracking</button><span class="tracking-updated">Last moved ${escapeHtml(relativeDate(job.applicationStageUpdatedAt || job.appliedAt || job.updatedAt))}</span></section>` : "";
  const markApplied = stage ? "" : `<button class="button button-outline" data-detail-action="applied">Mark applied</button>`;
  const openPosting = job.url ? `<button class="button button-dark" data-detail-action="open">Open original posting ↗</button>` : "";
  $("#detail-content").innerHTML = `<div class="modal-head"><div><div class="section-kicker">${escapeHtml(job.sourceName || "JOB LISTING")}</div><h2>${escapeHtml(displayTitle(job))}</h2><p>${escapeHtml(displayCompany(job))} · ${escapeHtml(decodeFeedText(job.location) || "Location not listed")}</p></div><button type="button" class="icon-button close-modal" aria-label="Close">×</button></div><section class="detail-section"><h4>Why this may fit</h4><div class="evidence-list">${bullets || "Add target roles or skills to see profile overlap."}</div></section><section class="detail-section"><h4>Listing details</h4><p>${escapeHtml(decodeFeedText(job.description || "No description was provided."))}</p></section>${tracking}<div class="detail-actions"><button class="button button-outline" data-detail-action="draft">Prepare a message</button>${markApplied}${openPosting}</div><section class="draft-panel hidden" id="draft-panel"><h4>Editable starter message</h4><textarea rows="7" aria-label="Editable application message"></textarea><p>Template only. Review every detail and edit it before use.</p></section>`;
  $("#detail-dialog").dataset.jobId = job.id;
  $("#detail-dialog").showModal();
}

document.querySelectorAll(".nav-item").forEach((item) => item.addEventListener("click", () => { currentView = item.dataset.view; render(); }));
$("#search-filter").addEventListener("input", render);
$("#fit-filter").addEventListener("change", () => { $("#fit-filter").dataset.autoFallback = ""; render(); });
$("#run-search").addEventListener("click", async () => {
  const button = $("#run-search");
  button.disabled = true;
  button.querySelector("span").textContent = "Searching…";
  try {
    // The server reads the persisted CV and preferences; never send CV text back through the browser request.
    const result = await api("/api/sync", { method: "POST", body: "{}" });
    await refresh();
    const errors = result.sources.filter((source) => source.error).length;
    const found = result.foundCount || 0;
    const relevant = result.relevantCount || 0;
    if (!relevant && found) { $("#fit-filter").value = "all"; $("#fit-filter").dataset.autoFallback = "true"; render(); }
    else if (relevant && $("#fit-filter").dataset.autoFallback === "true") { $("#fit-filter").value = "relevant"; $("#fit-filter").dataset.autoFallback = ""; render(); }
    const summary = !found ? "No listings returned by enabled sources" : !relevant ? `No close profile matches · showing ${found} listings ranked by fit` : `${relevant} profile matches${result.newCount ? ` · ${result.newCount} new` : ""}`;
    toast(`${summary}${errors ? ` · ${errors} source issue${errors === 1 ? "" : "s"}` : ""}`);
  } catch (error) { toast(error.message); }
  finally { button.disabled = false; button.querySelector("span").textContent = "Run search"; }
});

$("#profile-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  try {
    await api("/api/profile", { method: "PATCH", body: JSON.stringify({ name: form.elements.name.value, roles: list(form.elements.roles.value), level: form.elements.level.value, location: form.elements.location.value, workMode: form.elements.workMode.value, skills: list(form.elements.skills.value), dealbreakers: list(form.elements.dealbreakers.value), cvText: form.elements.cvText.value, autofill: { fullName: form.elements.autofillFullName.value, email: form.elements.autofillEmail.value, phone: form.elements.autofillPhone.value, city: form.elements.autofillCity.value, linkedin: form.elements.autofillLinkedin.value, github: form.elements.autofillGithub.value, portfolio: form.elements.autofillPortfolio.value } }) });
    $("#profile-dialog").close(); await refresh(); toast("Profile saved.");
  } catch (error) { toast(error.message); }
});

$("#extension-pair").addEventListener("click", async () => {
  const button = $("#extension-pair");
  button.disabled = true;
  $("#extension-pair-status").textContent = "Creating a private local pairing key…";
  try {
    const { token } = await api("/api/extension/pair", { method: "POST", body: "{}" });
    $("#extension-token").value = token;
    $("#extension-token-wrap").classList.remove("hidden");
    try {await navigator.clipboard.writeText(token); $("#extension-pair-status").textContent = "Key copied. Paste it into the JobScout Chrome extension.";}
    catch {$("#extension-pair-status").textContent = "Copy the key below and paste it into the JobScout Chrome extension.";}
  } catch (error) {$("#extension-pair-status").textContent = error.message;}
  finally {button.disabled = false;}
});

$("#extension-revoke").addEventListener("click", async () => {
  try {
    await api("/api/extension/pair", { method: "DELETE" });
    $("#extension-token").value = "";
    $("#extension-token-wrap").classList.add("hidden");
    $("#extension-pair-status").textContent = "Extension key revoked.";
  } catch (error) {$("#extension-pair-status").textContent = error.message;}
});

async function uploadCv(file) {
  if (!file) {return;}
  $("#cv-drop-status").textContent = "Extracting text…";
  $("#cv-status").textContent = "Extracting text locally…";
  try {
    const result = await api("/api/profile/cv", { method: "POST", body: file, headers: { "content-type": file.type || "application/octet-stream", "x-file-name": encodeURIComponent(file.name) } });
    $("#profile-form").elements.cvText.value = result.cvText;
    $("#cv-status").textContent = `${result.fileName} · ${result.characters.toLocaleString()} characters extracted`;
    await refresh();
    toast("CV added to your profile.");
  } catch (error) {
    $("#cv-status").textContent = error.message;
    $("#cv-drop-status").textContent = error.message;
  }
}

$("#cv-file").addEventListener("change", (event) => { void uploadCv(event.currentTarget.files[0]); });
$("#discover-cv-file").addEventListener("change", (event) => { void uploadCv(event.currentTarget.files[0]); event.currentTarget.value = ""; });
$("#discover-upload-cv").addEventListener("click", () => $("#discover-cv-file").click());
$("#discover-preferences").addEventListener("click", openProfile);
$("#cv-dropzone").addEventListener("dragover", (event) => { event.preventDefault(); event.currentTarget.classList.add("dragging"); });
$("#cv-dropzone").addEventListener("dragleave", (event) => { event.preventDefault(); event.currentTarget.classList.remove("dragging"); });
$("#cv-dropzone").addEventListener("drop", (event) => { event.preventDefault(); event.currentTarget.classList.remove("dragging"); void uploadCv(event.dataTransfer.files[0]); });

$("#clear-profile").addEventListener("click", async () => {
  const form = $("#profile-form");
  form.reset();
  $("#cv-status").textContent = "";
  form.elements.name.value = ""; form.elements.roles.value = ""; form.elements.level.value = "Entry level"; form.elements.location.value = ""; form.elements.workMode.value = ""; form.elements.skills.value = ""; form.elements.dealbreakers.value = ""; form.elements.cvText.value = "";
  for (const name of ["autofillFullName", "autofillEmail", "autofillPhone", "autofillCity", "autofillLinkedin", "autofillGithub", "autofillPortfolio"]) {form.elements[name].value = "";}
  try { await api("/api/profile", { method: "PATCH", body: JSON.stringify({ autofill: { fullName: "", email: "", phone: "", city: "", linkedin: "", github: "", portfolio: "" } }) }); await refresh(); toast("Profile cleared."); }
  catch (error) { toast(error.message); }
});

function inferJobSource(value) {
  const host = (() => { try {return new URL(value).hostname.toLowerCase();} catch {return "";} })();
  if (/ycombinator|workatastartup/.test(host)) {return "YC Work at a Startup";}
  if (/wellfound|angel\.co/.test(host)) {return "Wellfound";}
  if (/greenhouse/.test(host)) {return "Greenhouse company board";}
  if (/lever\.co/.test(host)) {return "Lever company board";}
  if (/ashbyhq/.test(host)) {return "Ashby company board";}
  if (/remotive/.test(host)) {return "Remotive";}
  if (/remoteok/.test(host)) {return "Remote OK";}
  if (/weworkremotely/.test(host)) {return "We Work Remotely RSS";}
  if (/remotefirstjobs/.test(host)) {return "Remote First Jobs RSS";}
  return "Manual link";
}

function showJobPreview(job, fit) {
  const panel = $("#job-link-preview");
  panel.classList.remove("hidden", "preview-error");
  $("#job-preview-title").textContent = [job.title, job.company].filter(Boolean).join(" · ") || "Job page found";
  $("#job-preview-summary").textContent = job.summary || "No short description was available from this page.";
  const bandName = fit.band === "strong" ? "Strong match" : fit.band === "possible" ? "Possible match" : "Low match";
  $("#job-preview-fit").textContent = `Profile fit: ${bandName}`;
  const evidence = [...(fit.reasons || []), ...(fit.gaps || [])].slice(0, 3);
  $("#job-preview-reasons").textContent = evidence.join(" ");
  $("#job-preview-fit").className = `job-preview-fit ${fit.band}`;
}

function autoFillJobField(field, value) {
  const clean = String(value || "").trim();
  if (!clean) {return;}
  if (!field.value.trim() || field.value === autoFilledJobFields[field.name]) {
    field.value = clean;
    autoFilledJobFields[field.name] = clean;
  }
}

async function previewJobLink() {
  const form = $("#job-form");
  const url = form.elements.url.value.trim();
  if (url && url === lastRequestedJobUrl) {return;}
  const requestId = ++jobPreviewRequest;
  const panel = $("#job-link-preview");
  if (!/^https?:\/\//i.test(url)) {
    $("#job-link-status").textContent = "Paste a public posting link to fetch its details.";
    panel.classList.add("hidden");
    return;
  }
  lastRequestedJobUrl = url;
  $("#job-link-status").textContent = "Fetching job details from the public page…";
  panel.classList.add("hidden");
  try {
    const result = await api("/api/jobs/preview", { method: "POST", body: JSON.stringify({ url }) });
    if (requestId !== jobPreviewRequest || form.elements.url.value.trim() !== url) {return;}
    const job = result.job;
    autoFillJobField(form.elements.title, job.title);
    autoFillJobField(form.elements.company, job.company);
    autoFillJobField(form.elements.location, job.location);
    autoFillJobField(form.elements.description, job.description);
    form.elements.source.value = inferJobSource(url);
    $("#job-link-status").textContent = job.foundStructuredJob ? `Job details found on ${job.sourceName}. Review and edit before adding.` : `Page details found on ${job.sourceName}. Check the fields before adding.`;
    showJobPreview(job, result.fit);
  } catch (error) {
    if (requestId !== jobPreviewRequest) {return;}
    lastRequestedJobUrl = "";
    $("#job-link-status").textContent = `${error.message} Enter the details manually if needed.`;
    panel.classList.add("hidden");
  }
}

$("#job-form").elements.url.addEventListener("input", () => {
  clearTimeout(jobPreviewTimer);
  lastRequestedJobUrl = "";
  jobPreviewTimer = setTimeout(() => { void previewJobLink(); }, 650);
});
$("#job-form").elements.url.addEventListener("change", () => { clearTimeout(jobPreviewTimer); void previewJobLink(); });

$("#job-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const description = `${form.elements.experience.value !== "unknown" ? `Experience level: ${form.elements.experience.selectedOptions[0].text}. ` : ""}${form.elements.description.value}`;
  try {
    await api("/api/jobs", { method: "POST", body: JSON.stringify({ title: form.elements.title.value, company: form.elements.company.value, location: form.elements.location.value, url: form.elements.url.value, source: form.elements.source.value, experienceLevel: form.elements.experience.value, description, summary: descriptionPreview(form.elements.description.value) }) });
    $("#job-dialog").close(); form.reset(); autoFilledJobFields = {}; $("#job-link-preview").classList.add("hidden"); $("#job-link-status").textContent = "Paste a public posting link to fetch its details."; currentView = "discover"; await refresh(); toast("Opportunity added and matched to your profile.");
  } catch (error) { toast(error.message); }
});

function showManualApplication() {
  const form = $("#application-form");
  form.reset();
  form.elements.stage.value = "applied";
  $("#application-dialog").showModal();
}

$("#application-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  try {
    await api("/api/applications", { method: "POST", body: JSON.stringify({ title: form.elements.title.value, company: form.elements.company.value, location: form.elements.location.value, url: form.elements.url.value, applicationStage: form.elements.stage.value, applicationNote: form.elements.note.value }) });
    $("#application-dialog").close();
    form.reset();
    currentView = "applied";
    await refresh();
    toast("Application added to your tracker.");
  } catch (error) {toast(error.message);}
});

$("#board-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  try {
    await api("/api/boards", { method: "POST", body: JSON.stringify({ provider: form.elements.provider.value, slug: form.elements.slug.value, company: form.elements.company.value, careersUrl: form.elements.careersUrl.value }) });
    form.reset(); await refresh(); toast("Company board added.");
  } catch (error) { toast(error.message); }
});

document.addEventListener("change", (event) => { void handleSourceChange(event); void handleApplicationStageChange(event); });

async function handleSourceChange(event) {
  if (!event.target.matches("[data-source]")) {return;}
  try { await api(`/api/sources/${encodeURIComponent(event.target.dataset.source)}`, { method: "PATCH", body: JSON.stringify({ enabled: event.target.checked }) }); await refresh(); }
  catch (error) { toast(error.message); }
}

async function moveApplication(jobId, stage) {
  try {
    await api(`/api/jobs/${encodeURIComponent(jobId)}`, { method: "PATCH", body: JSON.stringify({ applicationStage: stage }) });
    await refresh();
    toast(`Moved to ${applicationStages.find((item) => item.id === stage)?.label || "another stage"}.`);
  } catch (error) {toast(error.message);}
}

async function handleApplicationStageChange(event) {
  const select = event.target.closest("[data-application-stage]");
  if (!select) {return;}
  await moveApplication(select.dataset.applicationStage, select.value);
}

document.addEventListener("dragstart", (event) => {
  const card = event.target.closest(".application-card");
  if (!card || event.target.closest("select,a,button")) {return;}
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("text/plain", card.dataset.applicationJob);
  card.classList.add("is-dragging");
});

document.addEventListener("dragend", (event) => {
  event.target.closest(".application-card")?.classList.remove("is-dragging");
  document.querySelectorAll(".application-column.is-drop-target").forEach((column) => column.classList.remove("is-drop-target"));
});

document.addEventListener("dragover", (event) => {
  const lane = event.target.closest("[data-drop-stage]");
  if (!lane) {return;}
  event.preventDefault();
  lane.closest(".application-column")?.classList.add("is-drop-target");
  event.dataTransfer.dropEffect = "move";
});

document.addEventListener("dragleave", (event) => {
  const column = event.target.closest(".application-column");
  if (column && !column.contains(event.relatedTarget)) {column.classList.remove("is-drop-target");}
});

document.addEventListener("drop", (event) => {
  const lane = event.target.closest("[data-drop-stage]");
  if (!lane) {return;}
  event.preventDefault();
  lane.closest(".application-column")?.classList.remove("is-drop-target");
  const jobId = event.dataTransfer.getData("text/plain");
  if (jobId) {void moveApplication(jobId, lane.dataset.dropStage);}
});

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
    } else if (action.dataset.action === "dismiss") {
      const nextStatus = job.status === "dismissed" ? "new" : "dismissed";
      try { await api(`/api/jobs/${encodeURIComponent(job.id)}`, { method: "PATCH", body: JSON.stringify({ status: nextStatus }) }); await refresh(); toast(nextStatus === "dismissed" ? "Opportunity dismissed." : "Opportunity restored."); }
      catch (error) { toast(error.message); }
    }
  }
  const closeButton = event.target.closest(".close-modal");
  if (closeButton) { closeButton.closest("dialog")?.close(); }
  const detailAction = event.target.closest("[data-detail-action]");
  if (detailAction) {
    const job = state.jobs.find((item) => item.id === $("#detail-dialog").dataset.jobId);
    if (!job) {return;}
    if (detailAction.dataset.detailAction === "open") {window.open(job.url, "_blank", "noopener,noreferrer");}
    if (detailAction.dataset.detailAction === "applied") {
      try {
        await api(`/api/jobs/${encodeURIComponent(job.id)}`, { method: "PATCH", body: JSON.stringify({ status: "applied", applicationStage: "applied" }) });
        $("#detail-dialog").close(); await refresh(); toast("Marked as applied.");
      } catch (error) { toast(error.message); }
    }
    if (detailAction.dataset.detailAction === "save-tracking") {
      try {
        await api(`/api/jobs/${encodeURIComponent(job.id)}`, { method: "PATCH", body: JSON.stringify({ applicationStage: $("#detail-application-stage").value, applicationNote: $("#detail-application-note").value }) });
        $("#detail-dialog").close(); await refresh(); toast("Application tracking saved.");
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
["#empty-add", "#add-job-footer", "#source-add-job"].forEach((selector) => $(selector).addEventListener("click", () => $("#job-dialog").showModal()));
$("#application-discover").addEventListener("click", () => {currentView = "discover"; render();});
$("#add-application").addEventListener("click", showManualApplication);
$("#empty-add-application").addEventListener("click", showManualApplication);
$("#mobile-menu").addEventListener("click", () => document.querySelector(".sidebar").classList.toggle("open"));

try {
  await refresh();
} catch {
  toast("Could not load JobScout. Check that the local server is running.");
}
