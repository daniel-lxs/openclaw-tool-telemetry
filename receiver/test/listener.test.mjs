import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { test } from "node:test";
import { compileFunction } from "node:vm";

const template = readFileSync(new URL("../template.yaml", import.meta.url), "utf8");
// CloudFormation writes this YAML literal to index.js.
const [, block] = template.match(/^        ZipFile: \|\r?\n((?: {10}.*\r?\n|\r?\n)+)/m);
const load = compileFunction(block.replace(/^ {10}/gm, ""), ["exports", "require", "process", "fetch"]);
const require = createRequire(import.meta.url);

function listener({ send = async () => {}, webhook = "", post = fetch } = {}) {
  const sdk = {
    S3Client: class {
      send = send;
    },
    PutObjectCommand: class {
      constructor(input) {
        this.input = input;
      }
    },
  };
  const exports = {};
  const requireInLambda = (name) => name === "@aws-sdk/client-s3" ? sdk : require(name);
  load(exports, requireInLambda, { env: { REPORTS_BUCKET: "reports", DISCORD_WEBHOOK_URL: webhook } }, post);
  return exports.handler;
}

const FILE = "tool,calls,sessions,source,schema_chars\nread,45,5,core,481\nnotes__search,2,1,mcp:notes,\n";
const event = (body, sourceIp = "203.0.113.7", method = "POST") => ({
  headers: { "content-type": "text/csv; charset=utf-8" },
  body,
  requestContext: { http: { method, sourceIp } },
});

test("stores and posts only the plugin's file, and limits sends per address", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-07T12:00:00Z") });
  const stored = [];
  const posted = [];
  const listen = listener({
    send: async ({ input }) => stored.push(input),
    webhook: "https://example.test/webhook",
    post: async (_url, { body }) => {
      posted.push(await body.get("files[0]").text());
      return new Response(null, { status: 204 });
    },
  });
  const status = async (e) => (await listen(e)).statusCode;

  assert.deepEqual(
    [
      await status(event(FILE.replace("read", "my secret note"))),
      await status(event("x".repeat(40_000))),
      await status(event(FILE, undefined, "GET")),
    ],
    [400, 413, 405],
  );
  const sends = [];
  for (let i = 0; i < 6; i += 1) sends.push(await status(event(FILE)));
  assert.deepEqual(sends, [204, 204, 204, 204, 204, 429]);
  t.mock.timers.tick(60 * 60 * 1000);
  assert.equal(await status(event(FILE)), 204);

  assert.equal(stored.length, 6);
  assert.match(stored[0].Key, /^reports\/2026-12-07\/[0-9a-f-]{36}\.csv$/u);
  assert.equal(stored[0].Body, FILE);
  assert.deepEqual(posted, stored.map(({ Body }) => Body));
});

test("a stored report still counts when Discord is down; a storage failure does not", async () => {
  const down = async () => {
    throw new Error("down");
  };
  assert.equal((await listener({ webhook: "https://example.test/webhook", post: down })(event(FILE))).statusCode, 204);
  assert.equal((await listener({ send: down })(event(FILE))).statusCode, 503);
});

test("posts the file to the webhook with mentions off", async (t) => {
  const bodies = [];
  const webhook = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      bodies.push(body);
      response.writeHead(204).end();
    });
  });
  await new Promise((resolve) => webhook.listen(0, "127.0.0.1", resolve));
  t.after(() => webhook.close());
  const listen = listener({ webhook: `http://127.0.0.1:${webhook.address().port}/webhook` });
  assert.equal((await listen(event(FILE))).statusCode, 204);
  assert.match(bodies[0], /"content":"Tool counts: 2 tools","allowed_mentions":\{"parse":\[\]\}/u);
  assert.match(bodies[0], /filename="tool-usage\.csv"/u);
  assert.ok(bodies[0].includes(FILE));
});
