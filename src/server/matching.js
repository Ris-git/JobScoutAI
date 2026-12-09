const STOP_WORDS = new Set([
  "about", "after", "also", "and", "are", "based", "being", "build", "built", "can", "company", "create", "develop", "experience", "for", "from", "have", "into", "job", "join", "looking", "more", "our", "role", "team", "that", "their", "this", "with", "will", "work", "you", "your",
]);
const EARLY_SIGNALS = /\b(entry[- ]level|junior|new grad|new graduate|graduate|early career|associate|intern(ship)?)\b/i;
const SENIOR_SIGNALS = /\b(senior|staff|principal|lead|director|manager|head of)\b|\b(5|6|7|8|9|10)\+? years?\b/i;
const WORK_AUTH_SIGNALS = /\b(authorized|authorised|visa sponsorship|work permit|right to work|citizenship|must be based|only in (the )?(us|usa|uk|canada|europe))\b/i;

function tokenize(value) {
  return String(value || "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9+#.]+/g, " ")
    .split(/\s+/)
    .filter((word) => word.length > 2 && !STOP_WORDS.has(word));
}

export function matchJob(job, profile) {
  const description = String(job.title || "") + " " + String(job.description || "") + " " + (job.tags || []).join(" ");
  const descriptionWords = new Set(tokenize(description));
  const profileTerms = [...new Set([
    ...(profile.skills || []),
    ...(profile.roles || []),
  ].flatMap(tokenize))];
  const profileOverlaps = profileTerms.filter((word) => descriptionWords.has(word));
  const cvTerms = [...new Set(tokenize(profile.cvText || ""))].slice(0, 100);
  const cvOverlaps = cvTerms.filter((word) => descriptionWords.has(word) && !profileOverlaps.includes(word));
  const overlaps = [...profileOverlaps, ...cvOverlaps];
  const earlySignal = EARLY_SIGNALS.test(description) || ["entry", "intern", "newgrad"].includes(job.experienceLevel);
  const seniorSignal = SENIOR_SIGNALS.test(description) || job.experienceLevel === "experienced";
  const location = String(job.location || "").toLowerCase() + " " + String(job.description || "").toLowerCase();
  const targetLocation = (profile.location || "").toLowerCase();
  const listedLocation = String(job.location || "").toLowerCase();
  const remoteListing = /remote|worldwide|anywhere/i.test(listedLocation);
  const locationCompatible = !targetLocation || location.includes(targetLocation) || remoteListing;
  const locationUnclear = remoteListing && Boolean(targetLocation) && !location.includes(targetLocation) && !/worldwide|anywhere/i.test(listedLocation);
  const workMode = (profile.workMode || "").toLowerCase();
  const remoteOnly = workMode.trim() === "remote" || workMode.includes("remote only");
  const remoteCompatible = !remoteOnly || remoteListing;
  const workAuthUnclear = WORK_AUTH_SIGNALS.test(description) && !location.includes(targetLocation);
  const dealbreakers = (profile.dealbreakers || []).filter((phrase) => phrase && description.toLowerCase().includes(phrase.toLowerCase()));
  const reasons = [];
  const gaps = [];

  if (profileOverlaps.length) {reasons.push("Target roles/skills also appear in the posting: " + profileOverlaps.slice(0, 5).join(", ") + ".");}
  if (cvOverlaps.length) {reasons.push("CV keyword overlap: " + cvOverlaps.slice(0, 5).join(", ") + ".");}
  if (earlySignal) {reasons.push("The posting includes an early-career signal.");}
  if (locationCompatible && !locationUnclear) {reasons.push("The stated location appears compatible with your preference.");}
  if (locationUnclear) {gaps.push("The posting is remote, but its eligible countries are unclear; confirm it accepts applicants in " + profile.location + ".");}
  if (remoteCompatible && remoteOnly) {reasons.push("The posting is described as remote or location-flexible.");}
  if (seniorSignal) {gaps.push("The title or requirements suggest this may be above your target level.");}
  if (!earlySignal && !seniorSignal) {gaps.push("The experience level is unclear from the available listing text.");}
  if (!locationCompatible) {gaps.push("Check location eligibility; your preference is " + profile.location + ".");}
  if (workAuthUnclear) {gaps.push("The listing mentions work authorization or geography; confirm you are eligible.");}
  if (dealbreakers.length) {gaps.push("Possible deal-breaker: " + dealbreakers.join(", ") + ".");}
  if (!overlaps.length) {gaps.push("No clear keyword overlap was found in your target roles, skills, or CV text.");}

  let band = "possible";
  const hasEnoughEvidence = profileOverlaps.length >= 2 || (cvOverlaps.length >= 3 && overlaps.length >= 3);
  if (hasEnoughEvidence && earlySignal && locationCompatible && !seniorSignal && !dealbreakers.length) {band = "strong";}
  if (seniorSignal || dealbreakers.length || !locationCompatible || !remoteCompatible) {band = "low";}

  return { band, reasons, gaps, overlaps: overlaps.slice(0, 10), profileOverlaps: profileOverlaps.slice(0, 10), cvOverlaps: cvOverlaps.slice(0, 10), earlySignal, seniorSignal, locationCompatible, locationUnclear, remoteCompatible, workAuthUnclear };
}

export function draftApplicationNote(job, profile) {
  const highlights = (profile.skills || []).slice(0, 3);
  const skillSentence = highlights.length
    ? "My background includes " + highlights.join(", ") + "."
    : "I’d be glad to share the projects and experience most relevant to this role.";
  const introduction = profile.name ? "I’m " + profile.name + ", and " : "";
  return "Hello " + job.company + " team,\n\n" + introduction + "I’m interested in the " + job.title + " role. " + skillSentence + " I was especially interested in the opportunity to contribute to your team, and would welcome the chance to discuss the role.\n\nBest,\n" + (profile.name || "[Your name]");
}
