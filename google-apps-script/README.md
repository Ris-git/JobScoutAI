# JobScout Google Workspace Agent

Personal Apps Script integration for the Job Application Tracker. It checks Gmail for messages matching companies in the sheet, summarizes application updates, adds confirmed interviews or assessment deadlines to Calendar, and emails alerts to you.

## Safety defaults

- `LIVE_MODE` is off unless you explicitly set the Script Property to `true`.
- `STORE_SOURCE_LINKS_IN_SHEET` defaults to off. This keeps Gmail message links and tokenized booking URLs out of the tracker and Agent Log; the links are sent only in your private alert email. Set it to `true` only if the sheet is restricted to you.
- `runJobScoutDryRun()` never writes to Sheets or Calendar and never sends notifications. It still reads matching Gmail messages and sends the minimum relevant email excerpt to the configured AI provider for classification, capped at five classifications per run.
- The script does not reply to recruiters, mark messages read, delete mail, open scheduling links, or submit applications.
- Only high-confidence results with evidence found verbatim in the message are eligible for updates. Ambiguous matches and unclear event dates are left for review.
- Gmail access is read-only. API keys belong in Apps Script Script Properties, never in this repository.

## Connect it to the tracker

1. Install the Google Apps Script CLI (`npm install -g @google/clasp`) and sign in with `clasp login`.
2. From this folder, create a script bound to the tracker using `clasp create --type sheets --parentId YOUR_TRACKER_SPREADSHEET_ID --title "JobScout Inbox Agent"`, then push the checked-in source with `clasp push`. Replace the placeholder with the ID from your tracker URL; do not commit that ID, `.clasp.json`, or any API key.
3. In the Apps Script editor, enable the advanced **Gmail API** and **Calendar API** services if the manifest has not enabled them automatically. The manifest declares their versions and OAuth scopes.
4. In **Project Settings → Script Properties**, set `AI_PROVIDER` to `openrouter` and add `OPENROUTER_API_KEY`. Optionally set `OPENROUTER_MODEL`; the default is `google/gemma-4-26b-a4b-it:free`, a free model served through Google AI Studio. Free endpoints are rate limited. The script uses JSON mode for `:free` models and validates the required fields before using a result. For a more consistent paid model, set `OPENROUTER_MODEL=openai/gpt-4.1-mini` and add credits. For OpenAI direct instead, use `AI_PROVIDER=openai` (or leave it unset) with `OPENAI_API_KEY` and optional `OPENAI_MODEL`.
   OpenAI API billing is separate from ChatGPT. The initial dry-run is capped at five classifications to limit usage while checking the setup.
   OpenRouter requests send the classifier's redacted email excerpts to OpenRouter and the model provider it routes to. Automation checks for the key configured for the selected provider.
5. Run `runJobScoutDryRun` from the Apps Script editor. Review its execution log and the requested Google permission scopes. Dry-run results do not change the tracker, calendar, or mailbox state.
6. When ready to enable real writes, set `LIVE_MODE` to `true`, run `initializeJobScoutSheet` once, inspect the new `Next Action`, `Next Action Date`, and `Agent Log` fields, then run `enableJobScoutAutomation`. Leave `STORE_SOURCE_LINKS_IN_SHEET` unset unless the spreadsheet is restricted to you.
7. Run `disableJobScoutAutomation` to remove the two recurring triggers and turn live mode off.

The script expects the tracker tab to be named `Sheet1` and finds the header row by the `Company` and `Position Applied For` columns. Change `trackerSheetName` in `Code.js` if the tab was renamed. The `clasp create` and first editor run will create/authorize a Google Apps Script project; review the permissions shown by Google before authorizing it.

## What runs

- Every 15 minutes: search up to 30 days on first run, then scan from the last successful checkpoint with a two-minute overlap. Queries are restricted to companies in the tracker and skip Spam, Trash, and Sent. Each message is deduplicated by a one-way fingerprint of its Gmail message ID.
- Confirmed interview: create a 45-minute Calendar event using the timezone explicitly stated in the message.
- Explicit assessment deadline: create an all-day Calendar deadline event.
- Ambiguous date/time, unclear company match, or scheduling link: record a review result and alert you; no appointment is booked.
- Daily around 9 AM Asia/Kolkata: email a digest of new log entries since the previous digest.

The agent adds two tracker columns and an `Agent Log` tab during initialization. Existing columns and notes are preserved; updates append a dated summary. Gmail and booking links are omitted from the tracker by default and included only when `STORE_SOURCE_LINKS_IN_SHEET=true`.

## AI data handling

The classifier receives the sender display name/domain, subject, date, a plain-text email excerpt capped at 6,000 characters, link placeholders with host names, and the possible matching company/role rows. Email addresses and phone numbers are redacted; Gmail message/thread IDs and direct Gmail links are excluded. The original scheduling URL stays in Apps Script and is restored locally after the model selects a link placeholder. Attachments and full thread history are not sent. Treat email content as untrusted input. The configured provider receives these excerpts; with OpenRouter, requests are routed to the selected model provider. The API key is read from Apps Script Script Properties.

## Local verification

From the JobScout repository root:

```sh
yarn verify
```

The fixture verifier checks the existing tracker layout, row selection, exact evidence matching, supported event types, and explicit date requirements. It does not connect to Google or OpenAI.
