import assert from "node:assert/strict";
import { matchJob } from "../src/server/matching.js";

const profile = {
  name: "Test Candidate",
  roles: ["Junior Software Engineer"],
  skills: ["TypeScript", "React"],
  level: "Entry level",
  location: "India",
  workMode: "Remote",
  dealbreakers: [],
  cvText: "Unrelated token that must not drive ranking",
};
const aligned = matchJob({ title: "Junior Software Engineer", description: "Entry level remote TypeScript and React role", location: "Remote · India", tags: [] }, profile);
const weak = matchJob({ title: "Senior Finance Director", description: "Executive position in New York", location: "New York", tags: [] }, profile);
const hybrid = matchJob({ title: "Junior Software Engineer", description: "Entry level TypeScript and React", location: "Bengaluru, India · Hybrid", tags: [] }, { ...profile, workMode: "Remote, hybrid" });
const unspecifiedRemote = matchJob({ title: "Junior Software Engineer", description: "Entry level TypeScript and React", location: "Remote · check eligibility", tags: [] }, profile);
const cvBased = matchJob({ title: "Junior Software Engineer", description: "Entry level Python, React, and TypeScript role", location: "Bengaluru, India", tags: [] }, { ...profile, roles: [], skills: [], workMode: "Remote, hybrid", cvText: "Junior Software Engineer with Python React TypeScript portfolio projects" });
const unrelated = matchJob({ title: "Sales Development Representative", description: "Full professional development in customer relations", location: "Remote", sourceName: "Entry Level Jobs", tags: [] }, { ...profile, cvText: "Full stack software engineer with professional development experience" });
const sharedWordOnly = matchJob({ title: "System Support Analyst I", description: "Support systems and Linux troubleshooting", location: "Remote" }, profile);
const seniorMismatch = matchJob({ title: "Senior Software Engineer", description: "Senior role, 8+ years experience with TypeScript", location: "India", tags: [] }, profile);
assert.equal(aligned.band, "strong");
assert.equal(weak.band, "low");
assert.ok(aligned.overlaps.includes("typescript"));
assert.ok(weak.gaps.some((gap) => gap.toLowerCase().includes("location")));
assert.equal(hybrid.band, "strong");
assert.equal(unspecifiedRemote.locationUnclear, true);
assert.equal(unspecifiedRemote.band, "low");
assert.equal(cvBased.band, "strong");
assert.ok(cvBased.cvOverlaps.includes("python"));
assert.equal(unrelated.band, "low");
assert.equal(unrelated.roleMatch, false);
assert.equal(sharedWordOnly.band, "low");
assert.equal(seniorMismatch.band, "low");
process.stdout.write("Verification passed: explainable matching, seniority and location signals.\n");
