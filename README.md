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
- Review explainable fit signals; search, filter, save, and dismiss roles. Track applications on a five-stage board: Applied, Response received, Interview, Offer, and Closed. Move cards by drag-and-drop or the stage menu, and keep one short note per application.
- Add an application manually with a title and company; a job link is optional.
- Create an editable message starter and open the original posting to apply manually.
- Pair the optional Chrome extension to check a visible job against your profile and fill recognized, blank application fields for your review.

Matching is a transparent keyword and rules heuristic, not an AI model or a probability of getting hired. Job eligibility and freshness should be checked on the original listing.

## Sources

| Source | How it connects |
| --- | --- |
| Remote First Jobs, We Work Remotely | Public RSS feeds |
| Remotive, Remote OK | Public API adapters; disabled by default |
| Greenhouse, Lever, Ashby | Public APIs configured per employer |
| YC Work at a Startup, Wellfound | Add a listing URL manually; no official feed/API connector is configured |

JobScout does not log into job boards, use undocumented endpoints, or submit applications. The local server does not provide Gmail/WhatsApp digests or AI-generated application materials.

## Gmail and Calendar job tracking

An optional Google Apps Script integration for your application-tracker spreadsheet lives in [`google-apps-script/`](google-apps-script/). It checks Gmail for replies from companies in the tracker, records application updates, adds only explicitly confirmed interviews or assessment deadlines to Calendar, and emails you alerts. It runs separately from the local JobScout server and starts in dry-run mode. Follow the setup guide in that folder; keep API keys and `.clasp.json` out of Git.

## Chrome autofill extension

The personal Manifest V3 extension lives in [`extension/`](extension/). It needs no AI provider or API key. It reads the active page only after you click the extension, sends a short job summary to your local JobScout server for a fit explanation, and fills only blank, visible fields it can confidently identify from the details you confirmed in **Profile & CV → Chrome autofill**.

1. Start JobScout at <http://127.0.0.1:3000>.
2. Open **Profile & CV**, confirm the autofill details, and choose **Create pairing key**.
3. In Chrome, open `chrome://extensions`, enable Developer mode, choose **Load unpacked**, and select this repository’s `extension` folder.
4. Click the JobScout extension icon and paste the pairing key. The key is stored in Chrome extension storage; revoke it from JobScout’s profile dialog at any time.
5. Open a job page, click the extension, choose **Check job fit**, review the match, then choose **Fill recognized fields**. Review every filled value and submit the application yourself.

The initial autofill covers name, email, phone, city/location, LinkedIn, GitHub, and portfolio URL. It does not fill salary, work authorization, demographic or legal questions, long-form application answers, or upload a resume. It does not click through pages or submit forms. Page extraction and form detection are heuristic, so verify results and expect some custom ATS fields to be skipped. The extension sends the current page’s job title, company, location, description (up to 12,000 characters), and URL to the local server; the server uses your stored profile to return the match. It does not send the CV text to the extension. The pairing key grants access to the structured profile fields and should be treated as a secret.

## Local data

Your profile, extracted CV text, source settings, and saved jobs live in `data/store.json`. That file is excluded from Git. Keep the server bound to `127.0.0.1`; do not expose this personal app to the public internet.

## Development checks

```sh
yarn lint
yarn verify
```

The verification workflow is documented in [`skills/verify-jobscout/SKILL.md`](skills/verify-jobscout/SKILL.md).
