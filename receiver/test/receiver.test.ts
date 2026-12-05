import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { after, before, test } from "node:test";

const FILE = "tool,calls,sessions,source,schema_chars\nread,45,5,core,481\nnotes__search,2,1,mcp:notes,\n";
const posts: Array<{ status: number; body: string }> = [];
let webhookStatus = 204;
const webhook = createServer((request, response) => {
  let body = "";
  request.on("data", (chunk) => (body += chunk));
  request.on("end", () => {
    posts.push({ status: webhookStatus, body });
    response.writeHead(webhookStatus).end();
  });
});
let worker: ReturnType<typeof spawn>;
let endpoint = "";

before(async () => {
  await new Promise<void>((resolve) => webhook.listen(0, "127.0.0.1", resolve));
  const { port } = webhook.address() as { port: number };
  worker = spawn(
    "npx",
    ["wrangler", "dev", "--port", "0", "--var", `DISCORD_WEBHOOK_URL:http://127.0.0.1:${port}/webhook`],
    { stdio: ["ignore", "pipe", "pipe"], detached: true },
  );
  let output = "";
  endpoint = await new Promise<string>((resolve, reject) => {
    worker.stdout!.on("data", (chunk) => {
      output += chunk;
      const ready = /Ready on (http:\/\/\S+)/u.exec(output);
      if (ready) resolve(`${ready[1]}/api/tool-usage`);
    });
    worker.on("exit", () => reject(new Error(output)));
  });
});

after(() => {
  process.kill(-worker.pid!);
  webhook.close();
});

const post = (body: string) =>
  fetch(endpoint, { method: "POST", headers: { "content-type": "text/csv; charset=utf-8" }, body }).then(
    (r) => r.status,
  );

test("forwards a valid file to the webhook, rejects others, and limits each sender", async () => {
  assert.equal(await post(FILE), 204);
  assert.equal(posts.length, 1);
  assert.match(posts[0].body, /"content":"Tool counts: 2 tools"/u);
  assert.match(posts[0].body, /filename="tool-usage\.csv"/u);
  assert.ok(posts[0].body.includes(FILE));

  assert.equal(await post("tool,calls\nread,1\n"), 400);
  assert.equal(await post("x".repeat(40_000)), 413);
  assert.equal((await fetch(endpoint)).status, 405);
  assert.equal(posts.length, 1);

  webhookStatus = 500;
  assert.equal(await post(FILE), 502);
  assert.equal(posts.length, 2);

  webhookStatus = 204;
  assert.equal(await post(FILE), 429);
  assert.equal(posts.length, 2);
});
