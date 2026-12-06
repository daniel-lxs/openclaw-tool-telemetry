# Tool telemetry listener

An AWS Lambda that anyone can `POST` a tool-count report to, with no credentials
in the plugin. It checks the report, stores it in a private S3 bucket, and can
also post it to a Discord channel. Same shape as the `maintainer-nerfed-plugin`
service, much smaller: one function, one bucket, no database or queue.

Download or clone the `self-contained-listener` branch and run the commands below
from the `receiver/` directory. The template includes the listener and needs no build step.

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

Select the AWS CLI profile for the OpenClaw account and a region with Lambda
Function URLs, such as `us-east-1`. Check the account ID and the available regional
concurrency before creating the stack.

```sh
aws sts get-caller-identity --query Account --output text
aws lambda get-account-settings --query AccountLimit.UnreservedConcurrentExecutions --output text
```

The second command needs `lambda:GetAccountSettings` and must show at least
**102** for a new stack. The listener reserves two and AWS keeps 100 unreserved.
[AWS concurrency rules, checked 2026-12-06](https://docs.aws.amazon.com/lambda/latest/dg/configuration-concurrency.html)

| Identity | Required access |
| --- | --- |
| AWS CLI caller | CloudFormation actions `CreateChangeSet`, `DescribeChangeSet`, `ExecuteChangeSet` and `DescribeStacks` on this stack. Updates also use `GetTemplateSummary`. |
| CloudFormation | Create and manage the private S3 bucket, its settings and policy, the log group and retention, the Lambda role and inline policy, and the function, tags and reserved concurrency. It needs `iam:PassRole` for the Lambda role, `lambda:CreateFunctionUrlConfig` with `AuthType: NONE`, and `lambda:AddPermission` for public `lambda:InvokeFunctionUrl` and URL-only `lambda:InvokeFunction`. |
| Listener | The template grants `s3:PutObject` on `reports/*` and `logs:CreateLogStream` and `logs:PutLogEvents` on its log group. |
| Person verifying delivery | `cloudformation:DescribeStacks` for the outputs, `s3:ListBucket` on the reports bucket and `s3:GetObject` on `reports/*` to inspect the sample. |

By default CloudFormation uses the caller’s permissions. If OpenClaw uses a
dedicated execution role, grant it the resource permissions above and append `--role-arn "$CFN_ROLE_ARN"` to the deploy command. The caller
needs `iam:PassRole` on that role, and the role must trust `cloudformation.amazonaws.com`.

## Deploy

```sh
aws cloudformation deploy --stack-name tool-telemetry-listener \
  --template-file template.yaml --capabilities CAPABILITY_IAM
```

For Discord delivery, add `--parameter-overrides "DiscordWebhookUrl=$DISCORD_WEBHOOK_URL"`
with the channel’s webhook URL set privately in your shell. The default is S3 only.

## Verify and share the endpoint

Send a valid CSV and then a malformed one. The commands should print `204`
and `400`, respectively. If Discord delivery is enabled, the valid sample also
goes to that channel.

```sh
url=$(aws cloudformation describe-stacks --stack-name tool-telemetry-listener \
  --query "Stacks[0].Outputs[?OutputKey=='ListenerUrl'].OutputValue | [0]" --output text)
printf 'tool,calls,sessions,source,schema_chars\nread,1,1,core,12\n' |
  curl -sS -o /dev/null -w '%{http_code}\n' -H 'Content-Type: text/csv' --data-binary @- "$url"
printf 'not,a,tool,report\n' |
  curl -sS -o /dev/null -w '%{http_code}\n' -H 'Content-Type: text/csv' --data-binary @- "$url"
```

Open the bucket named by the stack’s `BucketName` output. Under
`reports/<UTC date>/`, confirm the valid sample added one matching CSV and the
malformed request added nothing. Run `printf '%s\n' "$url"` and send back that
full HTTPS URL, including the trailing slash. Use it for `OPENCLAW_TOOL_TELEMETRY_ENDPOINT` on
a Gateway or for `TOOL_TELEMETRY_ENDPOINT` in the plugin’s `src/send.ts`.

`npm test` checks the listener against a fake bucket and a local fake webhook.
