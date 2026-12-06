# Tool telemetry listener

An AWS Lambda that anyone can `POST` a tool-count report to, with no credentials
in the plugin. It checks the report, stores it in a private S3 bucket, and can
also post it to a Discord channel. Same shape as the `maintainer-nerfed-plugin`
service, much smaller: one function, one bucket, no database or queue.

This folder is self-contained, with no dependencies and no build step. Copy it
into its own repository as is.

## What it does

A `POST` to the Function URL with the plugin's CSV file:

| Check | Otherwise |
| --- | --- |
| `POST` with `text/csv` | `405` / `415` |
| 32 KiB at most | `413` |
| Exactly the plugin's format: header, up to 500 rows, tool names and numbers only (`src/format.mjs`, a copy of the plugin's check) | `400` |
| 5 reports per address per hour per running copy; the address is kept in memory only | `429` |
| Stored as `reports/<UTC date>/<random id>.csv` in the bucket | `503` if S3 fails |
| If a webhook is set: posted to Discord (`Tool counts: N tools`, mentions off, file attached) | logged; the report still counts |

A stored report is answered `204`. Nothing else is kept: no address, headers or
user agent. At most 2 copies run at once, so a flood is capped instead of
scaling.

## Set up

`template.yaml` creates everything in any AWS account: the bucket (private,
encrypted, TLS only, reports deleted after 30 days), a write-only role, the
function (`nodejs24.x`, arm64, 128 MB) and its public Function URL. It names no
account, bucket or region.

1. Optional: create a Discord channel and a webhook for it. The webhook URL is a
   secret; it goes in only as the stack's `DiscordWebhookUrl` parameter.
2. Deploy the stack, then upload `listener.zip` (`npm run package`) as the
   function's code. The stack starts with a placeholder that answers `503`.
3. Point the plugin at the `ListenerUrl` output: set `TOOL_TELEMETRY_ENDPOINT` in
   the plugin's `src/send.ts`, or `OPENCLAW_TOOL_TELEMETRY_ENDPOINT` on a Gateway
   to try it first.

The function uses the AWS SDK built into the Lambda runtime. Reserved
concurrency needs 100 spare concurrent executions in the account; drop
`ReservedConcurrentExecutions` on a brand-new account with a lower limit.

`npm test` checks the listener against a fake bucket and a local fake webhook.
