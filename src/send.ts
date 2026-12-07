import type { ReportKind } from "./contract.js";
import { isValidFile } from "./report.js";

/** Each report has its own format check and listener; tool counts are the first. */
const REPORTS: Record<ReportKind, { isValid: (file: string) => boolean; endpoint: () => string }> = {
  tools: {
    isValid: isValidFile,
    endpoint: () =>
      process.env.OPENCLAW_USAGE_TELEMETRY_TOOLS_ENDPOINT?.trim() ||
      "https://telemetry.openclaw.ai/api/tool-usage",
  },
};

export type SendStatus = "sent" | "invalid" | "rate-limited" | "failed";

/** One attempt; counts that fail to send are kept for the next daily send. */
export async function sendFile(report: ReportKind, file: string): Promise<SendStatus> {
  const { isValid, endpoint } = REPORTS[report];
  if (!isValid(file)) {
    return "invalid";
  }
  try {
    const response = await fetch(endpoint(), {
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
