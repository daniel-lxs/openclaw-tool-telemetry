import { randomUUID } from "node:crypto";
import { isValidFile, MAX_FILE_BYTES } from "./format.mjs";

export const SENDS_PER_ADDRESS = 5;
export const SEND_WINDOW_MS = 60 * 60 * 1000;

const reply = (statusCode) => ({ statusCode, headers: { "cache-control": "no-store" } });

export async function postToDiscord(webhookUrl, file) {
  const rows = file.split("\n").length - 2;
  const form = new FormData();
  form.append("payload_json", JSON.stringify({ content: `Tool counts: ${rows} tools`, allowed_mentions: { parse: [] } }));
  form.append("files[0]", new Blob([file], { type: "text/csv" }), "tool-usage.csv");
  const response = await fetch(webhookUrl, { method: "POST", body: form, signal: AbortSignal.timeout(5_000) });
  await response.body?.cancel();
  if (!response.ok) {
    throw new Error(`Discord answered ${response.status}`);
  }
}

export function createListener({ store, post, now = Date.now }) {
  const recent = new Map();
  function allow(address) {
    const since = now() - SEND_WINDOW_MS;
    for (const [key, times] of recent) {
      const kept = times.filter((at) => at > since);
      if (kept.length === 0) {
        recent.delete(key);
      } else {
        recent.set(key, kept);
      }
    }
    const times = recent.get(address) ?? [];
    if (times.length >= SENDS_PER_ADDRESS) {
      return false;
    }
    recent.set(address, [...times, now()]);
    return true;
  }
  return async (event) => {
    if (event.requestContext.http.method !== "POST") {
      return reply(405);
    }
    if (!/^text\/csv(?:\s*;|$)/iu.test(event.headers?.["content-type"] ?? "")) {
      return reply(415);
    }
    const raw = event.body ?? "";
    if (raw.length > (event.isBase64Encoded ? Math.ceil((MAX_FILE_BYTES * 4) / 3) + 4 : MAX_FILE_BYTES)) {
      return reply(413);
    }
    let file;
    try {
      file = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.from(raw, event.isBase64Encoded ? "base64" : "utf8"));
    } catch {
      return reply(400);
    }
    if (!isValidFile(file)) {
      return reply(400);
    }
    if (!allow(event.requestContext.http.sourceIp)) {
      return reply(429);
    }
    try {
      await store(`reports/${new Date(now()).toISOString().slice(0, 10)}/${randomUUID()}.csv`, file);
    } catch {
      console.error(JSON.stringify({ event: "store_failed" }));
      return reply(503);
    }
    try {
      await post(file);
    } catch {
      console.error(JSON.stringify({ event: "discord_failed" }));
    }
    return reply(204);
  };
}
