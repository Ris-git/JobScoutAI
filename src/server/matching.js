const STOP_WORDS = new Set(("about after again also among another around because become before being between both build built candidate career company could currently developed developing development different each early entry every example experience experienced following from further general global have hiring including into looking many more most must neither never other overall position professional provide related required responsibility responsibilities role roles seeking several should similar skilled some strong such technical their these they this through throughout under until using various where which while within without work working would your duties qualifications description opportunity opportunities learn success ability abilities preferably preferred minimum years year join team "+
  "the and for are was were with you our its their this that from have has had not but can will may who what when why how all any per via etc inc llc org com remote hybrid onsite on-site full time full-time part-time "+
  "jan feb mar apr jun jul aug sep oct nov dec 2024 2025 2026 2027 2028 2029 2030 2021 2022 2023 "+
  "india united states usa uk canada europe america new york san francisco london bengaluru bangalore").split(/\s+/));
const EARLY_SIGNALS = /\b(entry[- ]level|junior|new grad|new graduate|graduate|early career|associate|intern(ship)?)\b/i;
const SENIOR_SIGNALS = /\b(senior|staff|principal|lead|director|manager|head of|vice president|vp)\b|\b(5|6|7|8|9|10)\+? years?\b/i;
const WORK_AUTH_SIGNALS = /\b(authorized|authorised|visa sponsorship|work permit|right to work|citizenship|must be based|only in (the )?(us|usa|uk|canada|europe))\b/i;
const ROLE_SYNONYMS = new Map([
  ["sde", "software engineer"], ["software developer", "software engineer"],
  ["full stack", "fullstack"], ["full-stack", "fullstack"],
  ["ai developer", "ai engineer"], ["machine learning engineer", "ml engineer"],
]);
const SENIORITY_TERMS = new Set(["junior", "senior", "staff", "principal", "lead", "entry", "level", "graduate", "intern", "internship", "associate", "mid", "early"]);
const SHORT_TERMS = new Set(["ai", "ml", "ux", "qa"]);
const CV_SKILLS = new Set(("python java javascript typescript golang rust ruby php kotlin swift scala sql html css react angular vue nextjs node express django flask spring fastapi dotnet aws azure gcp docker kubernetes terraform git linux postgresql mysql mongodb redis graphql rest api machine learning deep learning llm nlp pytorch tensorflow scikitlearn pandas numpy spark databricks snowflake tableau powerbi excel figma jira salesforce cplusplus csharp" ).split(/\s+/));

function tokenize(value) {
  return String(value || "").toLowerCase().replaceAll(/[^a-z0-9+#.]+/g, " ").split(/\s+/)
    .filter((word) => (word.length > 2 || SHORT_TERMS.has(word)) && !STOP_WORDS.has(word) && !/^\d+$/.test(word));
}

function normalizeRole(value) {
  let role = String(value || "").toLowerCase().replaceAll(/[‐‑‒–—]/g, "-").replaceAll(/[^a-z0-9+#.]+/g, " ").trim();
  for (const [from, to] of ROLE_SYNONYMS) {role = role.replaceAll(from, to);}
  return role.replaceAll(/\s+/g, " ");
}

function meaningfulCvTerms(cvText) {
  const counts = new Map();
  for (const term of tokenize(cvText)) {counts.set(term, (counts.get(term) || 0) + 1);}
  // Repeated boilerplate and generic CV language is weak evidence; retain concrete, less common terms.
  const terms = [];
  for (const [term, count] of counts) {
    if (count <= 4 && term.length >= 3) {terms.push(term);}
    if (terms.length === 180) {break;}
  }
  return terms;
}

export function matchJob(job, profile) {
  const title = normalizeRole(job.title);
  const description = `${job.title || ""} ${job.description || ""} ${(job.tags || []).join(" ")}`.toLowerCase();
  const descriptionWords = new Set(tokenize(description));
  const titleWords = new Set(tokenize(title));
  const roles = (profile.roles || []).map(normalizeRole).filter(Boolean);
  const roleMatches = roles.map((role) => {
    const terms = tokenize(role).filter((term) => !SENIORITY_TERMS.has(term));
    const titleHits = terms.filter((term) => titleWords.has(term));
    const descriptionHits = terms.filter((term) => descriptionWords.has(term));
    return { role, terms, titleHits, descriptionHits, titleRatio: terms.length ? titleHits.length / terms.length : 0 };
  }).filter((item) => (item.terms.length === 1 && item.titleHits.length === 1) || (item.terms.length <= 2 && item.titleHits.length === item.terms.length) || (item.terms.length > 2 && item.titleHits.length >= 2 && item.titleRatio >= 0.66))
    .sort((a, b) => b.titleRatio - a.titleRatio || b.descriptionHits.length - a.descriptionHits.length);
  let matchedRole = roleMatches[0] || null;
  if (!matchedRole && roles.length === 0) {
    const cvTermsForTitle = meaningfulCvTerms(profile.cvText || "").filter((term) => titleWords.has(term) && !SENIORITY_TERMS.has(term));
    if (cvTermsForTitle.length >= 2) {
      matchedRole = { role: "your CV experience", terms: cvTermsForTitle, titleHits: cvTermsForTitle, descriptionHits: cvTermsForTitle, titleRatio: 1 };
    }
  }
  const skills = [...new Set((profile.skills || []).flatMap(tokenize))];
  const skillsSet = new Set(skills);
  const skillOverlaps = skills.filter((word) => descriptionWords.has(word));
  const explicitSkillTerms = new Set((profile.skills || []).flatMap(tokenize));
  const cvTerms = meaningfulCvTerms(profile.cvText || "").filter((term) => CV_SKILLS.has(term) || explicitSkillTerms.has(term));
  const cvOverlaps = cvTerms.filter((word) => descriptionWords.has(word) && !skillsSet.has(word));
  const overlaps = [...new Set([...(matchedRole?.titleHits || []), ...skillOverlaps, ...cvOverlaps])].slice(0, 10);
  const level = String(profile.level || "").toLowerCase();
  const earlySignal = EARLY_SIGNALS.test(description) || ["entry", "intern", "newgrad"].includes(job.experienceLevel) || /\b(0|1|2)\+? years?\b/i.test(description);
  const seniorSignal = SENIOR_SIGNALS.test((job.title || "") + " " + (job.description || "")) || job.experienceLevel === "experienced";
  const locationText = `${job.location || ""} ${job.description || ""}`.toLowerCase();
  const targetLocation = String(profile.location || "").toLowerCase().trim();
  const listedLocation = String(job.location || "").toLowerCase();
  const remoteListing = /remote|worldwide|anywhere/i.test(listedLocation);
  const locationCompatible = !targetLocation || locationText.includes(targetLocation) || /worldwide|anywhere/i.test(listedLocation);
  const locationUnclear = remoteListing && Boolean(targetLocation) && !locationCompatible;
  const workMode = String(profile.workMode || "").toLowerCase();
  const remoteOnly = /remote/.test(workMode) && !/hybrid|onsite|on-site/.test(workMode);
  const onsiteOnly = /onsite|on-site/.test(workMode) && !/remote|hybrid/.test(workMode);
  const remoteCompatible = !remoteOnly || remoteListing;
  const modeCompatible = remoteCompatible && (!onsiteOnly || !remoteListing);
  const workAuthUnclear = WORK_AUTH_SIGNALS.test(description) && Boolean(targetLocation) && !locationText.includes(targetLocation);
  const dealbreakers = (profile.dealbreakers || []).filter((phrase) => phrase && description.toLowerCase().includes(phrase.toLowerCase()));
  const wantsEarly = /entry|intern|graduate|early career|junior|new grad/.test(level) || roles.some((role) => /junior|intern|graduate|entry/.test(role));
  const levelMismatch = wantsEarly && seniorSignal;
  const reasons = [];
  const gaps = [];

  if (matchedRole) {reasons.push(`Role title aligns with “${matchedRole.role}”.`);}
  if (skillOverlaps.length) {reasons.push("Your listed skills appear in the posting: " + skillOverlaps.slice(0, 5).join(", ") + ".");}
  if (cvOverlaps.length) {reasons.push("Relevant CV terms also appear: " + cvOverlaps.slice(0, 4).join(", ") + ".");}
  if (earlySignal && wantsEarly) {reasons.push("The posting includes an early-career signal.");}
  if (targetLocation && !locationCompatible) {gaps.push("Location eligibility does not clearly include " + profile.location + ".");}
  if (locationUnclear) {gaps.push("Remote is listed, but eligible countries are unclear; confirm it accepts applicants in " + profile.location + ".");}
  if (remoteOnly && !remoteListing) {gaps.push("Your preference is remote, but this listing does not say it is remote.");}
  if (workAuthUnclear) {gaps.push("The listing mentions work authorization or geography; confirm you are eligible.");}
  if (levelMismatch) {gaps.push("This looks more senior than your selected " + profile.level + " level.");}
  if (dealbreakers.length) {gaps.push("Possible deal-breaker: " + dealbreakers.join(", ") + ".");}
  if (!matchedRole) {gaps.push("The job title does not closely match your target roles.");}
  if (wantsEarly && !earlySignal && !seniorSignal) {gaps.push("The experience level is unclear from the listing.");}
  if (!overlaps.length) {gaps.push("No specific skill or experience overlap was found in the CV/profile.");}

  const levelAligned = !wantsEarly || earlySignal;
  const enoughEvidence = Boolean(matchedRole) && (skillOverlaps.length >= 1 || cvOverlaps.length >= 2 || matchedRole.titleRatio >= 0.75);
  let band = enoughEvidence && levelAligned && !levelMismatch && locationCompatible && !locationUnclear && modeCompatible && !dealbreakers.length ? "strong" : "possible";
  if (!matchedRole || levelMismatch || !locationCompatible || !modeCompatible || dealbreakers.length) {band = "low";}
  return { band, reasons, gaps, overlaps, profileOverlaps: [...(matchedRole?.titleHits || []), ...skillOverlaps].slice(0, 10), cvOverlaps: cvOverlaps.slice(0, 10), earlySignal, seniorSignal, locationCompatible, locationUnclear, remoteCompatible, workAuthUnclear, roleMatch: Boolean(matchedRole), levelMismatch };
}

export function draftApplicationNote(job, profile) {
  const highlights = (profile.skills || []).slice(0, 3);
  const skillSentence = highlights.length
    ? "My background includes " + highlights.join(", ") + "."
    : "I’d be glad to share the projects and experience most relevant to this role.";
  const introduction = profile.name ? "I’m " + profile.name + ", and " : "";
  return "Hello " + job.company + " team,\n\n" + introduction + "I’m interested in the " + job.title + " role. " + skillSentence + " I was especially interested in the opportunity to contribute to your team, and would welcome the chance to discuss the role.\n\nBest,\n" + (profile.name || "[Your name]");
}
