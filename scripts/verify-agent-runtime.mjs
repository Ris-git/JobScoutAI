import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const code = await readFile(new URL("../google-apps-script/Code.js", import.meta.url), "utf8");
const emailText = "Your application for Gen AI Engineer at Rezifi is successful. Interview is confirmed for January 10, 2099 at 10 AM India Standard Time (Asia/Kolkata).";
const emailResult = {
  application_related: true,
  event_type: "interview",
  matched_row_number: 8,
  event_confirmed: true,
  scheduling_link_index: null,
  summary: "Interview confirmed for the Gen AI Engineer role.",
  next_action: "Attend the interview",
  event_start_iso: "2099-01-10T10:00:00+05:30",
  event_timezone: "Asia/Kolkata",
  deadline_date: null,
  scheduling_url: null,
  confidence: 0.98,
  evidence: "Interview is confirmed for January 10, 2099 at 10 AM India Standard Time (Asia/Kolkata).",
};

function makeSheet(data) {
  const grid = data.map((row) => [...row]);
  let writes = 0;
  return {
    grid,
    getLastColumn() { return Math.max(0, ...grid.map((row) => row.length)); },
    getLastRow() { return grid.length; },
    getDataRange() { return { getValues: () => grid.map((row) => [...row]) }; },
    getName() { return "Sheet1"; },
    getRange(row, column, rowCount = 1, columnCount = 1) {
      return {
        getValue() { return grid[row - 1]?.[column - 1] ?? ""; },
        getValues() { return Array.from({ length: rowCount }, (_, r) => Array.from({ length: columnCount }, (_, c) => grid[row - 1 + r]?.[column - 1 + c] ?? "")); },
        setValue(value) { writes += 1; grid[row - 1] ??= []; grid[row - 1][column - 1] = value; },
        setValues(values) { writes += 1; values.forEach((line, r) => { grid[row - 1 + r] ??= []; line.forEach((value, c) => { grid[row - 1 + r][column - 1 + c] = value; }); }); },
      };
    },
    appendRow(row) { writes += 1; grid.push([...row]); },
    getWrites() { return writes; },
  };
}

function createHarness(liveMode, classifiedResult = emailResult, messageBody = emailText, storeSourceLinks = false) {
  const tracker = makeSheet([
    ["", "", "", "", "", "", "", "", ""],
    ["", "JOB APPLICATION TRACKER"],
    ["", "Centralized tracking"],
    ["", "TOTAL APPLICATIONS"],
    ["", "EMAILS RECEIVED"],
    ["", ""],
    ["", "Company", "Position Applied For", "Location / Work Mode", "Salary / Compensation", "Received Email", "Interview Scheduled", "Job Offer", "Notes & Application Details"],
    ["", "Rezifi", "Fresher Gen AI Engineer", "Remote (India)", "₹12 LPA", "Pending", "No", "No", "Existing note"],
  ]);
  const sheets = { Sheet1: tracker };
  const properties = { LIVE_MODE: liveMode ? "true" : "false", OPENAI_API_KEY: "local-test-key", STORE_SOURCE_LINKS_IN_SHEET: storeSourceLinks ? "true" : "false" };
  const counters = { ai: 0, calendar: 0, email: 0 };
  const mail = [];
  const createdEvents = {};
  const aiPayloads = [];
  const spreadsheet = {
    getSheetByName(name) { return sheets[name] || null; },
    insertSheet(name) { sheets[name] = makeSheet([Array(13).fill("")]); return sheets[name]; },
  };
  const fullMessage = {
    id: "gmail-message-1",
    threadId: "gmail-thread-1",
    internalDate: String(Date.now()),
    payload: {
      headers: [
        { name: "From", value: "Talent Team <jobs@rezifi.example>" },
        { name: "Subject", value: "Rezifi interview confirmed" },
        { name: "Date", value: "Mon, 14 Dec 2026 10:00:00 +0530" },
      ],
      mimeType: "text/plain",
      body: { data: Buffer.from(messageBody).toString("base64url") },
    },
  };

  const context = vm.createContext({
    Date,
    JSON,
    console,
    PropertiesService: { getScriptProperties: () => ({ getProperty: (key) => properties[key] ?? null, setProperty: (key, value) => { properties[key] = String(value); } }) },
    SpreadsheetApp: { getActiveSpreadsheet: () => spreadsheet },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    Gmail: { Users: { Messages: {
      list: () => ({ messages: [{ id: fullMessage.id }] }),
      get: () => fullMessage,
    } } },
    Utilities: {
      base64DecodeWebSafe: (data) => Buffer.from(data, "base64url"),
      newBlob: (data) => ({ getDataAsString: () => Buffer.from(data).toString("utf8") }),
      formatDate: (date) => date.toISOString().slice(0, 10),
      DigestAlgorithm: { SHA_256: "SHA-256" },
      computeDigest: (algorithm, text) => Uint8Array.from(createHash("sha256").update(text).digest()),
    },
    UrlFetchApp: { fetch: (url, options) => {
      counters.ai += 1;
      const request = JSON.parse(options.payload);
      aiPayloads.push(request.messages[1].content);
      assert.equal(request.messages[1].content.includes("attachment contents"), false);
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ choices: [{ message: { content: JSON.stringify(classifiedResult) } }] }) };
    } },
    Calendar: { Events: {
      insert: (resource) => { counters.calendar += 1; createdEvents[resource.id] = resource; return { id: resource.id }; },
      get: (_calendar, id) => ({ id }),
    } },
    MailApp: { sendEmail: (...args) => { counters.email += 1; mail.push(args); } },
    Session: { getEffectiveUser: () => ({ getEmail: () => "candidate@example.com" }) },
    Logger: { log() {} },
    ScriptApp: { getProjectTriggers: () => [], deleteTrigger() {}, newTrigger: () => ({ timeBased() { return this; }, everyMinutes() { return this; }, atHour() { return this; }, everyDays() { return this; }, inTimezone() { return this; }, create() { return {}; } }) },
  });
  vm.runInContext(code, context);
  return { context, tracker, sheets, properties, counters, mail, aiPayloads };
}

const dry = createHarness(false);
const dryResult = vm.runInContext("JobScoutRuntime.runSync({ forceDryRun: true })", dry.context);
assert.equal(dryResult.dryRun, true);
assert.equal(dryResult.classified, 1);
assert.match(dryResult.results[0].outcome, /Dry run/);
assert.equal(dry.tracker.getWrites(), 0);
assert.equal(dry.counters.calendar, 0);
assert.equal(dry.counters.email, 0);

const live = createHarness(true);
const liveResult = vm.runInContext("JobScoutRuntime.runSync()", live.context);
assert.equal(liveResult.dryRun, false);
assert.equal(liveResult.classified, 1);
assert.equal(live.tracker.grid[7][5], "Yes");
assert.equal(live.tracker.grid[7][6], "Yes");
assert.doesNotMatch(live.tracker.grid[7][8], /https:\/\/mail\.google\.com/);
assert.equal(live.counters.calendar, 1);
assert.equal(live.counters.email, 1);
assert.equal(live.sheets["Agent Log"].grid.length, 2);

const aiCallsAfterFirstRun = live.counters.ai;
const secondRun = vm.runInContext("JobScoutRuntime.runSync()", live.context);
assert.equal(secondRun.classified, 0);
assert.equal(live.counters.ai, aiCallsAfterFirstRun);
assert.equal(live.counters.calendar, 1);
assert.equal(live.counters.email, 1);

const digest = vm.runInContext("JobScoutRuntime.sendDailyDigest()", live.context);
assert.equal(digest.sent, true);
assert.equal(live.counters.email, 2);
const secondDigest = vm.runInContext("JobScoutRuntime.sendDailyDigest()", live.context);
assert.equal(secondDigest.sent, false);

const scheduleResult = {
  application_related: true,
  event_type: "scheduling_link",
  matched_row_number: 8,
  event_confirmed: false,
  summary: "Choose an interview time from the booking page.",
  next_action: "Choose an interview slot",
  event_start_iso: null,
  event_timezone: null,
  deadline_date: null,
  scheduling_link_index: 0,
  confidence: 0.96,
  evidence: "Choose an interview time from the booking page.",
};
const scheduling = createHarness(true, scheduleResult, "Rezifi asks: Choose an interview time from the booking page https://calendly.com/rezifi/interview?token=private-token.");
vm.runInContext("JobScoutRuntime.runSync()", scheduling.context);
assert.equal(scheduling.counters.calendar, 0);
assert.equal(scheduling.counters.email, 1);
assert.doesNotMatch(scheduling.tracker.grid[7][8], /calendly\.com|mail\.google\.com/);
assert.equal(scheduling.sheets["Agent Log"].grid[1][6], "");
assert.doesNotMatch(scheduling.aiPayloads[0], /private-token|gmail-message-1|gmail-thread-1|mail\.google\.com/);
assert.match(scheduling.mail[0][2], /private-token/);

const privateScheduling = createHarness(true, scheduleResult, "Rezifi asks: Choose an interview time from the booking page https://calendly.com/rezifi/interview?token=private-token.", true);
vm.runInContext("JobScoutRuntime.runSync()", privateScheduling.context);
assert.match(privateScheduling.tracker.grid[7][8], /https:\/\/calendly\.com\/rezifi\/interview\?token=private-token/);
assert.match(privateScheduling.tracker.grid[7][8], /https:\/\/mail\.google\.com/);

process.stdout.write("Agent runtime verification passed: dry-run isolation, confirmed Calendar event, alerts, digest, and duplicate prevention.\n");
