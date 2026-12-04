import { isValidFile } from "./report.js";

export const TOOL_TELEMETRY_ENDPOINT = "https://telemetry.openclaw.ai/api/tool-usage";

export type SendStatus = "sent" | "invalid" | "rate-limited" | "failed";

/** One attempt, no retry: the person decides whether to send again. */
export async function sendFile(file: string): Promise<SendStatus> {
  if (!isValidFile(file)) {
    return "invalid";
  }
  const endpoint = process.env.OPENCLAW_TOOL_TELEMETRY_ENDPOINT?.trim() || TOOL_TELEMETRY_ENDPOINT;
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "user-agent": "openclaw-tool-usage/1",
      },
      body: file,
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    await response.body?.cancel();
    if (response.status === 204) {
      return "sent";
    }
    return response.status === 429 ? "rate-limited" : "failed";
  } catch {
    return "failed";
  }
}
