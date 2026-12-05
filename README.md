# Tool telemetry

See which tools your OpenClaw agents used in the last 30 days, and send those
counts to the OpenClaw team. The team uses them to decide which tools OpenClaw
keeps ready by default. Nothing is sent until you review the file and choose
**Send to OpenClaw**, and nothing is sent again unless you do it again.

## Install

```bash
openclaw plugins install @openclaw/tool-telemetry
```

To install a local build instead, run `npm run pack`, then
`openclaw plugins install ./tool-telemetry.tgz --accept-capabilities`.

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

The file carries no identifier, so a sent file can't be traced back to you. It
also can't be found and removed later.

## Where it goes

Send posts the file once to `https://telemetry.openclaw.ai/api/tool-usage`. The
receiver accepts only this format, limits how often one address can send, and
keeps no address, browser, or location data. If the receiver is unavailable,
the plugin says it couldn't send and doesn't retry.

To test against your own receiver, start the Gateway with
`OPENCLAW_TOOL_TELEMETRY_ENDPOINT` set to its full URL. It must answer `204` to
accept a file.

## Receiver

`receiver/` is the Cloudflare Worker that takes sent files. It accepts only the
format above, up to 3 sends a minute from one address, and posts each file to a
Discord webhook kept as a Worker secret.

```bash
cd receiver
npm ci
npx wrangler secret put DISCORD_WEBHOOK_URL   # once; paste the webhook URL
npx wrangler deploy
```

`npm test` in `receiver/` runs the Worker locally against a fake webhook.

## Develop

```bash
npm install
npm test
npm run build
npm run validate
```
