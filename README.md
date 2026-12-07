# Tool telemetry

An OpenClaw plugin that shows which tools your agents used in the last 30 days
and, only when you choose **Send to OpenClaw**, sends those counts to the
OpenClaw team. The team uses them to decide which tools OpenClaw keeps ready by
default.

This repository has two parts:

- **The plugin**, at the repository root (`src/`).
- **The listener**, in [`receiver/`](receiver/): an AWS Lambda anyone can `POST`
  a report to, with no credentials in the plugin. It stores each report in a
  private S3 bucket and can also post it to a Discord channel.

To put it into service, follow [Set up](#set-up) in order: deploy the listener,
point the plugin at it, publish the plugin, install it.

## What is tested

| Tested | Not tested |
| --- | --- |
| The commands in steps 1.1, 1.3 and 1.4 below, run as written against LocalStack (a local AWS emulator) in December 2026: the stack deployed, the valid sample got `204` and was stored once, the malformed one got `400` and stored nothing, and the stack and bucket were removed cleanly afterwards. | Real AWS. LocalStack does not check IAM permissions by default, so the permissions in step 1.2 are worked out from the template, not proven. |
| `npm test` in `receiver/`: format, size and rate-limit checks, storage, and Discord posting, against a fake bucket and webhook. | A real Discord channel. |
| `npm test` at the root: the plugin's counting and file format. | Publishing to ClawHub and installing from there. |
| Plugin and listener together, following steps 1, 2 and 4 as written: a real OpenClaw 2026.12.2 Gateway with the plugin installed from a local build ran agent turns with real tool calls (from a local stand-in model), and `openclaw tool-telemetry send --yes` delivered the report to the listener in LocalStack 4.14. The stored object was byte for byte the file the plugin showed. The same file with a free-text row, sent as `text/plain`, a `GET` and a 40 KB body got `400`, `415`, `405` and `413` and stored nothing. | |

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

Set `TOOL_TELEMETRY_ENDPOINT` in [`src/send.ts`](src/send.ts) to the full
`ListenerUrl`, including the trailing slash, and commit it. Every build after
that sends there. Until then it holds a placeholder address that does not
resolve, so sending fails.

To try one Gateway first without a new build, start it with
`OPENCLAW_TOOL_TELEMETRY_ENDPOINT` set to the same URL. That overrides the
built-in address.

### 3. Publish the plugin on ClawHub

This publishes `@openclaw/tool-telemetry` under the `openclaw` owner. Anyone can
install it from ClawHub once it is up. Use Node 24.16 or newer and a ClawHub
account that can publish for `openclaw`. Run it from a clone whose `origin` is
the repository the package should link to, with the step 2 commit pushed:
ClawHub records that repository and commit.

```bash
npm ci
npm run release:check   # tests, build, validate, then a dry run
npx clawhub login       # first time on this computer
npm run release         # publishes and waits for ClawHub's checks
```

The dry run should end with `Dry run - nothing will be published.`, showing
`Name: @openclaw/tool-telemetry` and the version. If any step prints an error,
stop there.

### 4. Install

```bash
openclaw plugins install @openclaw/tool-telemetry
```

Before it is on ClawHub, install a local build from the repository root:

```bash
npm ci
npm run build
npm run pack
openclaw plugins install ./tool-telemetry.tgz --accept-capabilities --force
```

`--force` confirms installing from a local file instead of ClawHub. Without it
the install is cancelled when nobody is there to confirm.

## Review and send in the Control UI

Open **Pages → Tool telemetry** in the sidebar. The page counts tool use from
your chat history on this Gateway with your own access: you see counts only for
sessions you can open.

1. Choose **Review and send**.
2. Check the table, or switch to **Exact file** to see the bytes that would be
   sent.
3. Choose **Send to OpenClaw**, or **Save a copy** to keep the file without
   sending it.

## Review and send from the terminal

```bash
openclaw tool-telemetry              # print the counts and the exact file
openclaw tool-telemetry save counts.csv
openclaw tool-telemetry send         # print the file, then ask before sending
```

`openclaw tool-telemetry send --yes` sends without asking, for scripts.

## What the file contains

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

Send posts the file once to the address set in step 2. The listener accepts
only this format and limits how often one address can send. It stores the file
and nothing else: the sender's address is held in memory for up to an hour for
that limit and never stored, though AWS itself receives it with each request.
If the listener is unavailable, the plugin says it couldn't send and doesn't
retry.

## Develop

```bash
npm install
npm test
npm run build
npm run validate
```
