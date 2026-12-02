# Audit closed conversations every night with the Procedly API

A small Node.js script that sends the conversations your helpdesk closed since the last run to the
[Procedly Audit API](https://procedly.com/guides/api/audits), writes the results to a CSV file and posts a summary
to Slack. Run it once a night from cron or GitHub Actions.

The step-by-step guide is at **https://procedly.com/guides/audit-conversations-nightly**.

## What you need

- Node.js 22.18 or later. The script runs TypeScript directly, with no build step and no runtime dependencies.
- A Procedly **API key**. An admin creates it in **Settings → API keys**.
- At least one **published** process in Procedly. Drafts aren't used for audits.
- Optional: a Slack [incoming webhook](https://api.slack.com/messaging/webhooks) for the summary.

## Run it

```bash
git clone https://github.com/procedly/audit-api-example.git
cd audit-api-example
export PROCEDLY_API_KEY=pa_live_...   # never commit the key
npm start
```

With the sample data, the script audits four made-up conversations from `sample-data/conversations`: a cancellation
handled well, one with a discount above the limit, a damaged parcel and a question no process covers. To get
matches, publish processes like "Subscription cancellation" and "Damaged package". Both are Procedly templates.

Each audited process uses 5 executions from your plan. A conversation no process fits uses none, and sending the same
conversation again returns the saved result as `duplicate` without using executions.

## Environment variables

| Variable | Default | What it does |
| --- | --- | --- |
| `PROCEDLY_API_KEY` | (required) | Your company's API key. |
| `CONVERSATIONS_DIR` | `sample-data/conversations` | Folder with one JSON file per closed conversation. |
| `SINCE_HOURS` | empty (all files) | Only audit conversations closed in the last N hours, for example `24` for a nightly run. |
| `SLACK_WEBHOOK_URL` | empty | Posts the summary to Slack. Without it, the summary goes to the console. |

## Files

| File | Step |
| --- | --- |
| `src/export.ts` | Load the conversations closed since the last run. **Replace this with your helpdesk's API.** |
| `src/procedly.ts` | Send a batch of up to 10 conversations to `POST /api/v1/audits`. |
| `src/index.ts` | Batches, retries after a timeout, the rate limit or a server error, then the summary. |
| `src/summary.ts` | One CSV row per audited process, and the Slack message. |
| `.github/workflows/nightly-audit.yml` | Runs the script every night at 02:00 UTC. |

## Use your own helpdesk

`loadClosedConversations` in `src/export.ts` reads JSON files so the sample runs without a helpdesk account. Replace
it with a call to your helpdesk's API or a query on your data warehouse that returns the conversations closed since the
last run. For each one, send either:

- plain text with one message per line, starting with `Customer:` or `Agent:`, or
- the JSON of one conversation exported from Text (LiveChat, HelpDesk), Chatbase, Intercom or Zendesk, as an object.

Add `ticket_id`, `agent` and `handled_by` (`ai` or `human`) so you can find the conversation in your reports.

## Run it every night with GitHub Actions

1. Push this repository to your own GitHub account, as a **private** repository if your conversations are real.
2. In **Settings → Secrets and variables → Actions**, add the secret `PROCEDLY_API_KEY` and, if you want Slack,
   `SLACK_WEBHOOK_URL`.
3. The workflow runs every night with `SINCE_HOURS: 24` and keeps the CSV as a run artifact. Point `CONVERSATIONS_DIR`
   (or `src/export.ts`) at your own conversations first: the sample files are older than 24 hours, so a scheduled run
   finds none of them.

Or with cron on your own server. Keep the key out of the crontab: copy `.env.example` to `.env` (it's in
`.gitignore`), fill in `PROCEDLY_API_KEY`, make it readable only by the user that runs the job (`chmod 600 .env`)
and load it in the job:

```cron
0 2 * * * cd /opt/audit-api-example && set -a && . ./.env && set +a && SINCE_HOURS=24 node src/index.ts >> audit.log 2>&1
```

## Privacy

Procedly doesn't keep the conversations you send. The AI model reads each one for the audit, and Procedly keeps only the
result. The CSV this script writes stays where you run it. The conversations in `sample-data` are
made up and contain no personal data.

## License

MIT. See [LICENSE](LICENSE).
