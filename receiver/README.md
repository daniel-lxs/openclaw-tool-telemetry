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
| Exactly the plugin's format: header, up to 500 rows, tool names and numbers only | `400` |
| 5 reports per address per hour per running copy; the address is kept in memory only | `429` |
| Stored as `reports/<UTC date>/<random id>.csv` in the bucket | `503` if S3 fails |
| If a webhook is set: posted to Discord (`Tool counts: N tools`, mentions off, file attached) | logged; the report still counts |

A stored report is answered `204`. Nothing else is kept: no address, headers or
user agent. At most 2 copies run at once, so a flood is capped instead of
scaling.

## Set up

`template.yaml` creates the bucket (private,
encrypted, TLS only, reports deleted after 30 days), a write-only role, the
function (`nodejs24.x`, arm64, 128 MB) and its public Function URL. It names no
account, bucket or region.

Run this command from this directory with the AWS CLI credentials and region for the target account.

```sh
aws cloudformation deploy --stack-name tool-telemetry-listener \
  --template-file template.yaml --capabilities CAPABILITY_IAM
```

For Discord delivery, add `--parameter-overrides "DiscordWebhookUrl=$DISCORD_WEBHOOK_URL"`
with the channel’s webhook URL set privately in your shell. The default is S3 only.

Use the stack’s `ListenerUrl` output for `OPENCLAW_TOOL_TELEMETRY_ENDPOINT`
on a Gateway or for `TOOL_TELEMETRY_ENDPOINT` in the plugin’s `src/send.ts`.
The template contains the listener and uses the Lambda runtime’s AWS SDK.

The stack reserves two concurrent executions in the chosen region. It needs at
least 102 unreserved before deployment. [AWS concurrency rules, checked 2026-12-06](https://docs.aws.amazon.com/lambda/latest/dg/configuration-concurrency.html)

`npm test` checks the listener against a fake bucket and a local fake webhook.
