import assert from "node:assert/strict";
import { test } from "node:test";
import { buildReport, isValidFile } from "../src/report/tools.ts";

test("lists every tool with its source and skips incognito sessions", () => {
  const report = buildReport({
    sessions: [
      {
        key: "agent:main:main",
        usage: {
          toolUsage: {
            tools: [
              { name: "read", count: 3 },
              { name: "acme_lookup", count: 2 },
              { name: "github__list", count: 4 },
            ],
          },
        },
        contextWeight: {
          tools: {
            entries: [
              { name: "read", source: "openclaw", sourceName: "core", schemaChars: 481 },
              { name: "acme_lookup", source: "openclaw", sourceName: "acme", schemaChars: 900 },
            ],
            deferred: {
              entries: [
                { name: "github__list", source: "mcp", sourceName: "github", serverName: "github", schemaChars: 300 },
              ],
            },
          },
        },
      },
      {
        key: "agent:main:dashboard:incognito-abc",
        usage: { toolUsage: { tools: [{ name: "read", count: 50 }] } },
      },
      {
        key: "agent:main:telegram:dm:1",
        usage: { toolUsage: { tools: [{ name: "read", count: 1 }, { name: "pick_file", count: 1 }] } },
        contextWeight: {
          tools: { entries: [{ name: "pick_file", source: "client", sourceName: "desktop", schemaChars: 120 }] },
        },
      },
    ],
  });
  assert.equal(
    report.file,
    [
      "tool,calls,sessions,source,schema_chars",
      "github__list,4,1,mcp:github,300",
      "read,4,2,core,481",
      "acme_lookup,2,1,acme,900",
      "pick_file,1,1,client:desktop,120",
      "",
    ].join("\n"),
  );
  assert.deepEqual([report.sessions, report.uses], [2, 11]);
  assert.equal(isValidFile(report.file), true);
});

test("Send refuses anything but the exact file format", () => {
  const valid = "tool,calls,sessions,source,schema_chars\nread,4,2,core,481\n";
  assert.deepEqual(
    [
      valid,
      valid.trimEnd(),
      valid.replace("481", "481,extra"),
      valid.replace("read", "my secret note"),
      valid.replace("core", "Core Plugin"),
      valid.replace("4,2", "2,4"),
      `${valid}read,1,1,core,\n`,
    ].map(isValidFile),
    [true, false, false, false, false, false, false],
  );
});
