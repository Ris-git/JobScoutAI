# JobScout

A local, single-user job-search assistant for finding and reviewing early-career roles. It gathers listings from selected public feeds and employer boards, explains profile overlap and uncertainty, and keeps application decisions under your control.

## Run locally

Requires Node.js 22.18+ and Yarn.

```sh
yarn install
yarn start
```

Open <http://127.0.0.1:3000>. The server stays local; daily sync runs only while it is running. To start without the startup feed check:

```sh
JOBSCOUT_SYNC_ON_START=false yarn start
```

## What it does

- Store target roles, experience level, location, work mode, skills, deal-breakers, and CV text.
- Extract text from PDF, TXT, or Markdown CVs up to 8 MB. Review the text before saving; CV keywords provide secondary matching evidence.
- Search Remote First Jobs and We Work Remotely RSS feeds. Remotive and Remote OK adapters are available but off by default.
- Add public Greenhouse, Lever, or Ashby employer boards by board slug.
- Add any job by URL, including YC Work at a Startup and Wellfound listings.
- Deduplicate by posting URL, preserve source attribution, and show per-source errors.
- Review explainable fit signals; search, filter, save, dismiss, and track applications.
- Create an editable message starter and open the original posting to apply manually.

Matching is a transparent keyword and rules heuristic, not an AI model or a probability of getting hired. Job eligibility and freshness should be checked on the original listing.

## Sources

| Source | How it connects |
| --- | --- |
| Remote First Jobs, We Work Remotely | Public RSS feeds |
| Remotive, Remote OK | Public API adapters; disabled by default |
| Greenhouse, Lever, Ashby | Public APIs configured per employer |
| YC Work at a Startup, Wellfound | Add a listing URL manually; no official feed/API connector is configured |

JobScout does not log into job boards, use undocumented endpoints, or submit applications. Gmail/WhatsApp digests and AI-generated application materials are not implemented.

## Local data

Your profile, extracted CV text, source settings, and saved jobs live in `data/store.json`. That file is excluded from Git. Keep the server bound to `127.0.0.1`; do not expose this personal app to the public internet.

## Development checks

```sh
yarn lint
yarn verify
```

The verification workflow is documented in [`skills/verify-jobscout/SKILL.md`](skills/verify-jobscout/SKILL.md).
