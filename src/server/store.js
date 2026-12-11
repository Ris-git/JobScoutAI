import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("../../", import.meta.url));
const storePath = join(projectRoot, "data", "store.json");
let writeQueue = Promise.resolve();

export const defaultSources = [
  {
    id: "remote-first-entry-level",
    name: "Remote First Jobs · Entry Level",
    kind: "rss",
    attribution: "Remote First Jobs",
    attributionUrl: "https://remotefirstjobs.com/",
    url: "https://remotefirstjobs.com/rss/jobs/entry-level.rss",
    enabled: true,
  },
  {
    id: "we-work-remotely-programming",
    name: "We Work Remotely · Programming",
    kind: "rss",
    attribution: "We Work Remotely",
    attributionUrl: "https://weworkremotely.com/",
    url: "https://weworkremotely.com/categories/remote-programming-jobs.rss",
    enabled: true,
  },
  {
    id: "remotive",
    name: "Remotive · Software",
    kind: "json",
    attribution: "Remotive",
    attributionUrl: "https://remotive.com/",
    url: "https://remotive.com/api/remote-jobs?category=software-dev",
    enabled: false,
  },
  {
    id: "remote-ok",
    name: "Remote OK",
    kind: "json",
    attribution: "Remote OK",
    attributionUrl: "https://remoteok.com/",
    url: "https://remoteok.com/api",
    enabled: false,
  },
];

function createInitialStore() {
  return {
    profile: {
      name: "",
      roles: ["Junior Software Engineer", "AI Engineer"],
      level: "Entry level",
      location: "India",
      workMode: "Remote, hybrid",
      skills: [],
      dealbreakers: ["Senior roles", "relocation required"],
      cvText: "",
      cvFileName: "",
      autofill: {
        fullName: "",
        email: "",
        phone: "",
        city: "",
        linkedin: "",
        github: "",
        portfolio: "",
      },
    },
    jobs: [],
    sources: defaultSources,
    boards: [],
    lastSyncAt: null,
    runs: [],
    extensionTokenHash: "",
  };
}

export async function readStore() {
  try {
    return JSON.parse(await readFile(storePath, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") {throw error;}
    const store = createInitialStore();
    await writeStore(store);
    return store;
  }
}

export async function updateStore(mutator) {
  let result;
  const operation = writeQueue.then(async () => {
    const store = await readStore();
    result = await mutator(store);
    await writeStore(store);
  });
  writeQueue = operation.catch(() => {});
  await operation;
  return result;
}

async function writeStore(store) {
  const tempPath = storePath + ".tmp";
  await mkdir(dirname(storePath), { recursive: true });
  await writeFile(tempPath, JSON.stringify(store, null, 2) + "\n", { mode: 0o600 });
  await rename(tempPath, storePath);
}
