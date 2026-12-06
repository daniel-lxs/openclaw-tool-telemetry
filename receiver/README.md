# Tool telemetry listener

Takes the tool-count files the Tool telemetry plugin sends and posts each one to
a Discord channel through a webhook. It is a Cloudflare Worker with no storage of
its own: the Discord channel is where reports live.

This folder is self-contained. Copy it into its own repository as is.

## What it does

`POST /api/tool-usage` with the plugin's CSV file:

| Check | Otherwise |
| --- | --- |
| `POST` only | `405` |
| Body 32 KiB at most | `413` |
| 3 sends a minute per address (Workers rate limit keyed by address; the Worker itself stores nothing) | `429` |
| Exactly the plugin's format: header, up to 500 rows, tool names and numbers only (`src/format.ts`, a copy of the plugin's check) | `400` |
| Posted to the webhook as a message (`Tool counts: N tools`, mentions off) with the file attached | `502` if Discord refuses |

A file that gets through is answered `204`. Worker logging is off
(`observability` is off) and keeps no address, header or file.

## Set up

1. Create a Discord channel and a webhook for it.
2. Store the webhook URL as the Worker secret `DISCORD_WEBHOOK_URL`. It never
   goes in the code or the config.
3. Deploy with Wrangler (`npm ci`, then `npm run deploy`).
4. Point the plugin at `https://<your host>/api/tool-usage`. The plugin's built-in
   address is `https://telemetry.openclaw.ai/api/tool-usage`; route that host to
   the Worker, or change `TOOL_TELEMETRY_ENDPOINT` in the plugin's `src/send.ts`.

`npm test` starts the Worker locally with `wrangler dev` and checks it against a
fake webhook.
