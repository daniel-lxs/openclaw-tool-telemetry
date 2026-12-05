import { MAX_FILE_BYTES, isValidFile } from "../../src/report.ts";

type Env = {
  DISCORD_WEBHOOK_URL: string;
  SENDER_LIMIT: { limit(options: { key: string }): Promise<{ success: boolean }> };
};

const PATH = "/api/tool-usage";

function reply(status: number): Response {
  return new Response(null, { status });
}

async function forward(env: Env, file: string): Promise<boolean> {
  const rows = file.split("\n").length - 2;
  const form = new FormData();
  form.append(
    "payload_json",
    JSON.stringify({ content: `Tool counts: ${rows} tools`, allowed_mentions: { parse: [] } }),
  );
  form.append("files[0]", new Blob([file], { type: "text/csv" }), "tool-usage.csv");
  const response = await fetch(env.DISCORD_WEBHOOK_URL, { method: "POST", body: form });
  await response.body?.cancel();
  return response.ok;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (new URL(request.url).pathname !== PATH) {
      return reply(404);
    }
    if (request.method !== "POST") {
      return reply(405);
    }
    const length = Number(request.headers.get("content-length"));
    if (!Number.isInteger(length) || length <= 0 || length > MAX_FILE_BYTES) {
      return reply(413);
    }
    const sender = request.headers.get("cf-connecting-ip") ?? "unknown";
    if (!(await env.SENDER_LIMIT.limit({ key: sender })).success) {
      return reply(429);
    }
    const file = await request.text();
    if (!isValidFile(file)) {
      return reply(400);
    }
    try {
      return reply((await forward(env, file)) ? 204 : 502);
    } catch {
      return reply(502);
    }
  },
};
