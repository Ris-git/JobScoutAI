import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const code = await readFile(new URL("../google-apps-script/Code.js", import.meta.url), "utf8");
const context = vm.createContext({
  console,
  Utilities: {
    base64DecodeWebSafe: (data) => Buffer.from(data, "base64url"),
    newBlob: (data) => ({ getDataAsString: () => Buffer.from(data).toString("utf8") }),
    DigestAlgorithm: { SHA_256: "SHA-256" },
    computeDigest: (_algorithm, value) => Uint8Array.from(createHash("sha256").update(value).digest()),
  },
});
const agent = vm.runInContext(`${code}\nJobScoutAgent;`, context);

const sampleSheet = [
  ["", "", "", "", "", "", "", "", ""],
  ["", "JOB APPLICATION TRACKER"],
  ["", "Centralized tracking"],
  ["", "TOTAL APPLICATIONS"],
  ["", "EMAILS RECEIVED"],
  ["", ""],
  ["", "Company", "Position Applied For", "Location / Work Mode", "Salary / Compensation", "Received Email", "Interview Scheduled", "Job Offer", "Notes & Application Details"],
  ["", "Rezifi", "Fresher Gen AI Engineer", "Remote (India)", "₹12 LPA", "Pending", "No", "No", "Existing note"],
  ["", "Elip AI (Elips AI)", "Software Engineer Intern", "Gurugram / Remote (India)", "Stipend", "Pending", "No", "No", ""],
];

const parsed = agent.parseTrackerForTests(sampleSheet);
assert.equal(parsed.header.rowIndex, 6);
assert.equal(parsed.applications.length, 2);
assert.equal(parsed.applications[0].rowNumber, 8);
assert.equal(parsed.applications[0].company, "Rezifi");
assert.equal(parsed.columns.notes, 8);
assert.equal(parsed.columns.interview, 6);

const matched = agent.findApplicationCandidates(parsed.applications, "Recruiting <jobs@rezifi.example>", "Interview: Rezifi Gen AI Engineer", "Thank you for applying to Rezifi.");
assert.equal(matched.length, 1);
assert.equal(matched[0].rowNumber, 8);
assert.equal(agent.findApplicationCandidates(parsed.applications, "newsletter@example.com", "Weekly update", "No job application here.").length, 0);

const result = agent.parseModelContent(JSON.stringify({
  application_related: true,
  event_type: "interview",
  matched_row_number: 8,
  event_confirmed: true,
  summary: "Interview invitation for the Gen AI Engineer role.",
  next_action: "Attend the interview",
  event_start_iso: "2026-12-20T10:00:00+05:30",
  event_timezone: "Asia/Kolkata",
  deadline_date: null,
  scheduling_link_index: null,
  confidence: 0.95,
  evidence: "Interview invitation for the Gen AI Engineer role.",
}));
assert.equal(agent.isHighConfidence(result), true);
assert.equal(agent.sha256Hex("gmail-message-1").length, 64);
assert.notEqual(agent.sha256Hex("gmail-message-1"), "gmail-message-1");
assert.equal(agent.evidenceIsSupported(result, "Your Rezifi interview is set for the Gen AI Engineer role."), false);
assert.equal(agent.evidenceIsSupported(result, "Interview invitation for the Gen AI Engineer role."), true);
assert.equal(agent.isValidExplicitEvent(result), true);
assert.equal(agent.isValidExplicitEvent({ ...result, event_confirmed: false }), false);
assert.equal(agent.isValidExplicitEvent({ event_type: "interview", event_start_iso: "2026-12-20T10:00:00", event_timezone: "Asia/Kolkata" }), false);
assert.equal(agent.isValidExplicitEvent({ event_type: "assessment", deadline_date: "2026-12-21" }), true);
assert.equal(agent.isValidExplicitEvent({ event_type: "assessment", deadline_date: "next week" }), false);
assert.equal(agent.isValidExplicitEvent({ event_type: "assessment", deadline_date: "2026-99-99" }), false);
const privateDetails = agent.prepareModelMessage({
  id: "private-message-id",
  threadId: "private-thread-id",
  gmailUrl: "https://mail.google.com/mail/u/0/#all/private-thread-id",
  from: "Recruiter <recruiter@rezifi.example>",
  subject: "Interview for Rezifi",
  date: "Mon, 14 Dec 2026 10:00:00 +0530",
  body: "Choose a time at https://calendly.com/rezifi/interview?token=private-token. Call 9876543210 or email me at recruiter@rezifi.example.",
});
assert.match(privateDetails.body, /\[LINK_0 calendly\.com\]/);
assert.doesNotMatch(privateDetails.body, /9876543210|recruiter@rezifi\.example|private-token/);
assert.doesNotMatch(JSON.stringify({ from: privateDetails.from, subject: privateDetails.subject, date: privateDetails.date, body: privateDetails.body, links: privateDetails.links }), /private-message-id|private-thread-id|mail\.google\.com|private-token|recruiter@rezifi\.example/);
const linkResult = agent.attachSchedulingLink({ event_type: "scheduling_link", scheduling_link_index: 0, confidence: 0.95 }, privateDetails);
assert.equal(linkResult.scheduling_url, "https://calendly.com/rezifi/interview?token=private-token");
assert.equal(agent.attachSchedulingLink({ event_type: "scheduling_link", scheduling_link_index: 3, confidence: 0.95 }, privateDetails).confidence, 0);
const textPayload = (text, filename = "") => ({ mimeType: "text/plain", filename, body: { data: Buffer.from(text).toString("base64url") } });
assert.equal(agent.extractPlainText({ mimeType: "multipart/mixed", parts: [textPayload("Body text"), textPayload("attachment contents", "resume.txt")] }), "Body text");
assert.equal(agent.extractPlainText({ mimeType: "multipart/mixed", parts: [textPayload("attachment contents", "resume.txt")] }), "");
assert.match(agent.buildSearchQuery("Rezifi", 123), /after:123/);
assert.match(agent.buildSearchQuery("Rezifi", 123), /-in:sent/);
assert.match(agent.buildSearchQuery("Elip AI (Elips AI)", 123), /\{ "elip ai" "elips ai" \}/);

const request = agent.buildModelRequest({ body: "small excerpt" }, [{ company: "Rezifi", role: "Engineer" }]);
assert.equal(request.response_format.type, "json_schema");
assert.match(request.messages[0].content, /untrusted data/i);
assert.match(request.messages[0].content, /A scheduling link is not a booked event/i);
assert.match(request.messages[0].content, /never for time choices/i);
assert.equal(JSON.parse(request.messages[1].content).email.body, "small excerpt");

assert.throws(() => agent.parseModelContent(JSON.stringify({ event_type: "unknown", confidence: 0.9 })), /unsupported event type/);
assert.throws(() => agent.parseModelContent(JSON.stringify({ event_type: "offer", confidence: 4 })), /between 0 and 1/);

process.stdout.write("Agent fixture verification passed: sheet mapping, company matching, evidence, events, and safe extraction prompt.\n");
