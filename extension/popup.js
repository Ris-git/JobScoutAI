const $ = (selector) => document.querySelector(selector);
const API = "http://127.0.0.1:3000";
let profile = null;
let activeTabId = null;
let scannedJob = null;

async function request(path, options = {}, token = "") {
  const headers = { ...(options.body ? { "content-type": "application/json" } : {}), ...(token ? { authorization: "Bearer " + token } : {}), ...options.headers };
  const response = await fetch(API + path, { ...options, headers, cache: "no-store" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {throw new Error(data.error || "JobScout returned " + response.status + ".");}
  return data;
}

function setConnected(isConnected) {
  $("#connection-dot").classList.toggle("connected", isConnected);
  $("#connect-view").classList.toggle("hidden", isConnected);
  $("#job-view").classList.toggle("hidden", !isConnected);
}

async function loadConnection(token) {
  const result = await request("/api/extension/profile", {}, token);
  profile = result.profile;
  await chrome.storage.local.set({ pairingToken: token });
  setConnected(true);
}

async function initialize() {
  const { pairingToken } = await chrome.storage.local.get("pairingToken");
  if (!pairingToken) {setConnected(false); return;}
  try {await loadConnection(pairingToken);}
  catch (error) {
    await chrome.storage.local.remove("pairingToken");
    setConnected(false);
    $("#connect-status").textContent = error.message;
  }
}

$("#connect").addEventListener("click", async () => {
  const token = $("#pairing-key").value.trim();
  $("#connect-status").textContent = "Connecting to your local JobScout…";
  $("#connect").disabled = true;
  try {await loadConnection(token); $("#connect-status").textContent = "";}
  catch (error) {$("#connect-status").textContent = error.message;}
  finally {$("#connect").disabled = false;}
});

async function readCurrentJob() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !/^https?:/.test(tab.url || "")) {throw new Error("Open an HTTP or HTTPS job posting to use the scanner.");}
  activeTabId = tab.id;
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
  const [result] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => globalThis.jobScoutPage?.readJob() });
  if (!result?.result) {throw new Error("Could not inspect this page. Try refreshing it and scan again.");}
  return result.result;
}

$("#scan").addEventListener("click", async () => {
  $("#scan").disabled = true;
  $("#scan-status").textContent = "Reading the visible job posting…";
  $("#match-card").classList.add("hidden");
  $("#fill").classList.add("hidden");
  try {
    scannedJob = await readCurrentJob();
    const pairingToken = (await chrome.storage.local.get("pairingToken")).pairingToken;
    const result = await request("/api/extension/match", { method: "POST", body: JSON.stringify(scannedJob) }, pairingToken);
    scannedJob = result.job;
    $("#job-title").textContent = scannedJob.title || "Job posting";
    $("#job-company").textContent = [scannedJob.company, scannedJob.location].filter(Boolean).join(" · ") || new URL(scannedJob.url).hostname;
    const match = result.fit;
    const labels = { strong: "Strong fit", possible: "Possible fit", low: "Low fit" };
    $("#fit-band").textContent = labels[match.band] || "Profile fit";
    $("#fit-score").textContent = (match.overlaps || []).length + " evidence overlaps";
    const reasons = [...(match.reasons || []), ...(match.gaps || [])].slice(0, 5);
    $("#fit-reasons").innerHTML = reasons.length ? reasons.map((reason) => "<div>• " + escapeHtml(reason) + "</div>").join("") : "<div>Add roles and skills to JobScout to get a more useful match.</div>";
    $("#match-card").classList.remove("hidden");
    $("#fill").classList.remove("hidden");
    $("#scan-status").textContent = scannedJob.description ? "Job details read. Review fit, then fill recognized fields." : "Only limited job details were readable; the match may be incomplete.";
  } catch (error) {$("#scan-status").textContent = error.message;}
  finally {$("#scan").disabled = false;}
});

$("#fill").addEventListener("click", async () => {
  if (!profile || !activeTabId) {return;}
  $("#fill").disabled = true;
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: activeTabId },
      func: (savedProfile) => globalThis.jobScoutPage?.fillProfile(savedProfile),
      args: [profile],
    });
    const report = result?.result;
    if (!report) {throw new Error("The page could not be filled. Run the scan again.");}
    $("#scan-status").textContent = report.filled.length
      ? "Filled " + report.filled.length + " field(s): " + report.filled.join(", ") + ". Review the page before continuing."
      : "No blank fields matched your confirmed details. Nothing was changed.";
  } catch (error) {$("#scan-status").textContent = error.message;}
  finally {$("#fill").disabled = false;}
});

$("#disconnect").addEventListener("click", async () => {
  await chrome.storage.local.remove("pairingToken");
  profile = null;
  scannedJob = null;
  setConnected(false);
});

function escapeHtml(text) {
  return String(text).replaceAll(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

void initialize();
