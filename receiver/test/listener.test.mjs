import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { createListener, postToDiscord, SEND_WINDOW_MS } from "../src/listener.mjs";

const FILE = "tool,calls,sessions,source,schema_chars\nread,45,5,core,481\nnotes__search,2,1,mcp:notes,\n";
const event = (body, sourceIp = "203.0.113.7", method = "POST") => ({
  headers: { "content-type": "text/csv; charset=utf-8" },
  body,
  requestContext: { http: { method, sourceIp } },
});

test("stores and posts only the plugin's file, and limits sends per address", async () => {
  let clock = Date.parse("2026-12-07T12:00:00Z");
  const stored = [];
  const posted = [];
  const listen = createListener({
    store: async (key, file) => void stored.push([key, file]),
    post: async (file) => void posted.push(file),
    now: () => clock,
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
  clock += SEND_WINDOW_MS;
  assert.equal(await status(event(FILE)), 204);

  assert.equal(stored.length, 6);
  assert.match(stored[0][0], /^reports\/2026-12-07\/[0-9a-f-]{36}\.csv$/u);
  assert.equal(stored[0][1], FILE);
  assert.deepEqual(posted, stored.map(([, file]) => file));
});

test("a stored report still counts when Discord is down; a storage failure does not", async () => {
  const down = async () => {
    throw new Error("down");
  };
  assert.equal((await createListener({ store: async () => {}, post: down })(event(FILE))).statusCode, 204);
  assert.equal((await createListener({ store: down, post: async () => {} })(event(FILE))).statusCode, 503);
});

test("posts the file to the webhook with mentions off", async () => {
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
  await postToDiscord(`http://127.0.0.1:${webhook.address().port}/webhook`, FILE);
  webhook.close();
  assert.match(bodies[0], /"content":"Tool counts: 2 tools","allowed_mentions":\{"parse":\[\]\}/u);
  assert.match(bodies[0], /filename="tool-usage\.csv"/u);
  assert.ok(bodies[0].includes(FILE));
});
