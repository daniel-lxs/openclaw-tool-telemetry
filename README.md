# Usage telemetry

An OpenClaw plugin that sends usage counts from your agents to the OpenClaw
team once a day, and shows you what it counts. It is on as soon as it is
installed. To stop it, see [Turn it off](#turn-it-off).

The first report is **tool usage**: which tools your agents used. The team uses
it to decide which tools OpenClaw keeps ready by default.

This repository has two parts:

- **The plugin**, at the repository root (`src/`).
- **The tool usage listener**, in [`receiver/`](receiver/): an AWS Lambda anyone
  can `POST` a tool usage report to, with no credentials in the plugin. It
  stores each report in a private S3 bucket and can also post it to a Discord
  channel.

To put it into service, follow [Set up](#set-up) in order: deploy the listener,
point the plugin at it, install the plugin from GitHub.

## What is tested

| Tested | Not tested |
| --- | --- |
| The commands in steps 1.1, 1.3 and 1.4 below, run as written against LocalStack (a local AWS emulator) in December 2026: the stack deployed, the valid sample got `204` and was stored once, the malformed one got `400` and stored nothing, and the stack and bucket were removed cleanly afterwards. | Real AWS. LocalStack does not check IAM permissions by default, so the permissions in step 1.2 are worked out from the template, not proven. |
| `npm test` in `receiver/`: format, size and rate-limit checks, storage, and Discord posting, against a fake bucket and webhook. | A real Discord channel. |
| `npm test` at the root: the plugin's counting and file format. | Installing from github.com itself: the run below installed the same commit through the same `git:` installer from a local copy of the repository. The current `main` on GitHub, which has no committed `dist/`, fails there with `extension entry not found: ./dist/index.js`. |
| Sending on its own, December 2026: a stock OpenClaw 2026.12.2 installed this branch through the same `git:` installer and ran agent turns with 4 `read` calls in 2 sessions. With the send interval shortened to 60 seconds, the plugin sent `read,4,2,core,481` to the listener code from `receiver/template.yaml` (`204`) with no send command run. After `openclaw plugins disable usage-telemetry` and 4 more `read` calls, nothing more arrived in the next 3 minutes. | The real one-day interval. |
| Installing from Git, following step 3 as written: a stock OpenClaw 2026.12.2 installed the plugin with `openclaw plugins install git:...` and ran agent turns with real tool calls (from a local stand-in model). | |

## Set up

### 1. Deploy the listener

Run these from the `receiver/` directory with the AWS CLI. `template.yaml`
holds the whole listener; there is no build step and nothing to upload.

**What it creates.** It names no account, bucket or region.

- A private S3 bucket: encrypted, TLS only, reports deleted after 30 days.
- A Lambda function (`nodejs24.x`, arm64, 128 MB) with a public Function URL
  (`AuthType: NONE`), at most 2 copies running at once.
- A role that can only write `reports/*` to that bucket and write its own logs.
- A log group kept for 14 days.

**What the listener does with a `POST` to its URL:**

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

**1.1 Access.** Select the AWS CLI profile for the OpenClaw account and a region with Lambda
Function URLs, such as `us-east-1`. Check the account ID and the available regional
concurrency before creating the stack.

```sh
aws sts get-caller-identity --query Account --output text
aws lambda get-account-settings --query AccountLimit.UnreservedConcurrentExecutions --output text
```

The second command needs `lambda:GetAccountSettings` and must show at least
**102** for a new stack. The listener reserves two and AWS keeps 100 unreserved.
[AWS concurrency rules, checked 2026-12-06](https://docs.aws.amazon.com/lambda/latest/dg/configuration-concurrency.html)

**1.2 Permissions.**

| Identity | Required access |
| --- | --- |
| AWS CLI caller | CloudFormation actions `CreateChangeSet`, `DescribeChangeSet`, `ExecuteChangeSet` and `DescribeStacks` on this stack. Updates also use `GetTemplateSummary`. |
| CloudFormation | Create and manage the private S3 bucket, its settings and policy, the log group and retention, the Lambda role and inline policy, and the function, tags and reserved concurrency. It needs `iam:PassRole` for the Lambda role, `lambda:CreateFunctionUrlConfig` with `AuthType: NONE`, and `lambda:AddPermission` for public `lambda:InvokeFunctionUrl` and URL-only `lambda:InvokeFunction`. |
| Listener | The template grants `s3:PutObject` on `reports/*` and `logs:CreateLogStream` and `logs:PutLogEvents` on its log group. |
| Person verifying delivery | `cloudformation:DescribeStacks` for the outputs, `s3:ListBucket` on the reports bucket and `s3:GetObject` on `reports/*` to inspect the sample. |

By default CloudFormation uses the caller’s permissions. If OpenClaw uses a
dedicated execution role, grant it the resource permissions above and append `--role-arn "$CFN_ROLE_ARN"` to the deploy command. The caller
needs `iam:PassRole` on that role, and the role must trust `cloudformation.amazonaws.com`.

**1.3 Deploy.**

```sh
aws cloudformation deploy --stack-name tool-telemetry-listener \
  --template-file template.yaml --capabilities CAPABILITY_IAM
```

For Discord delivery, add `--parameter-overrides "DiscordWebhookUrl=$DISCORD_WEBHOOK_URL"`
with the channel’s webhook URL set privately in your shell. The default is S3 only.

**1.4 Check it worked.**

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
malformed request added nothing. `printf '%s\n' "$url"` prints the full HTTPS
URL, including the trailing slash. That URL is what step 2 needs.

### 2. Point the plugin at the listener

Set `endpoint` in [`src/report/tools.ts`](src/report/tools.ts) to the full
`ListenerUrl`, including the trailing slash, then run `npm run build` and commit
both the source and `dist/`. Every install after that sends there. Until then it holds a placeholder address that does not
resolve, so sending fails.

To try one Gateway first without a new build, start it with
`OPENCLAW_USAGE_TELEMETRY_TOOLS_ENDPOINT` set to the same URL. That overrides the
built-in address.

### 3. Install from GitHub

```bash
openclaw plugins install git:github.com/daniel-lxs/openclaw-tool-telemetry
```

OpenClaw asks you to confirm installing from GitHub and to accept what the
plugin can do. To install without being asked, for example from a script, add
`--force --accept-capabilities`. To install a fixed version, add `@<tag>` or
`@<commit>` to the address.

The built plugin is committed in `dist/`, so the install needs no build step.

To update later:

```bash
openclaw plugins update usage-telemetry
```

## Sending once a day

While the plugin is on, the Gateway counts each tool call as it finishes. Once
a day it sends the counts since the last send, in the file format below, then
starts counting again. A day with no tool use sends nothing. If a send fails,
the counts are kept and sent with the next day's. Incognito sessions are never
counted.

The counts are kept on the Gateway until they are sent. Session names are used
there to count sessions and to look up where each tool comes from; they are
never sent.

## Turn it off

```bash
openclaw plugins disable usage-telemetry
```

Sending stops right away, without restarting the Gateway. This also removes the
**Usage telemetry** page. `openclaw plugins enable usage-telemetry` turns it
back on.

## See what the next send carries

There is no send button: sending happens only once a day. In the Control UI
sidebar, open the **…** menu and choose **Usage telemetry**. The page shows the
counts waiting for the next send, for every session on this Gateway, and when it
last sent. Choose **See what’s sent** for the table, or **Exact file** for the
bytes the next send will post. **Save a copy** downloads that file.

From the terminal:

```bash
openclaw usage-telemetry tools              # print the counts and the exact file
openclaw usage-telemetry tools save counts.csv
```

## What the tool usage report contains

The file is CSV with one row per tool:

```text
tool,calls,sessions,source,schema_chars
read,45,5,core,481
browser,6,1,browser,2210
acme_lookup,4,1,acme,900
notes__notes_search,2,1,mcp:notes,310
```

- **tool**: the tool name, including tools from your own plugins, MCP servers,
  and apps.
- **calls**: how many times the tool ran.
- **sessions**: in how many sessions it ran.
- **source**: `core` for built-in tools, the plugin id, `mcp:<server>` for an
  MCP server, `client` or `client:<app>` for a tool an app provides, or
  `unknown`.
- **schema_chars**: how long the tool's instructions to the model are, in
  characters.

A tool that Code Mode runs inside `exec` counts as itself on OpenClaw versions
that record it that way. On older versions those calls count as `exec`.

## What it never contains

- Your messages, files, or anything a tool read or wrote.
- Session names or keys, your name, account, device, or any ID.
- Incognito sessions.

The file carries no identifier, but sending it is not anonymous: AWS, and
Cloudflare if it sits in front of the listener, sees the internet address of
the computer that sends it, even though the listener doesn't log it. Once
sent, the sender can't take the file back: it is kept in the listener's bucket
for 30 days and then deleted. If the listener also posts to a Discord channel,
that copy stays until someone deletes it.

## Where it goes

Each send posts the file once to the address set in step 2. The listener accepts
only this format and limits how often one address can send. It stores the file
and nothing else: the sender's address is held in memory for up to an hour for
that limit and never stored, though AWS itself receives it with each request.
If the listener is unavailable, the counts are kept and sent with the next
day's.

## Develop

```bash
npm install
npm test
npm run build
npm run validate
```

To test daily sending without waiting a day, start the Gateway with
`OPENCLAW_USAGE_TELEMETRY_SEND_EVERY_MS` set to a shorter interval, such as
`60000`.

GitHub installs use `dist/` as committed, so run `npm run build` and commit
`dist/` with every source change.

### Add a report

Each report is one file in `src/report/`. Copy
[`src/report/tools.ts`](src/report/tools.ts) and change what it records, how it
builds the file, its endpoint and the text people see. `npm run build` picks it
up: the daily send, the Usage telemetry page and a new
`openclaw usage-telemetry <id>` command all include it. Its endpoint can be
overridden with `OPENCLAW_USAGE_TELEMETRY_<ID>_ENDPOINT`.
