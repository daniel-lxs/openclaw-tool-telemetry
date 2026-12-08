import { randomUUID } from "node:crypto";
import type { OpenClawPluginApi } from "openclaw/plugin-sdk/plugin-entry";
import { PLUGIN_ID } from "./contract.js";
import type { AnyReport } from "./report-kit.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

type Stored = Record<string, unknown> & { at: number };
type SendStatus = "sent" | "invalid" | "rate-limited" | "failed";

/** How often counts are sent; the override exists so a test run need not wait a day. */
function sendEveryMs(): number {
  const override = Number(process.env.OPENCLAW_USAGE_TELEMETRY_SEND_EVERY_MS);
  return override > 0 ? override : DAY_MS;
}

function endpointOf(report: AnyReport): string {
  return (
    process.env[`OPENCLAW_USAGE_TELEMETRY_${report.id.toUpperCase()}_ENDPOINT`]?.trim() ||
    report.endpoint
  );
}

/** One attempt; counts that fail to send are kept for the next daily send. */
async function sendFile(report: AnyReport, file: string): Promise<SendStatus> {
  if (!report.isValid(file)) {
    return "invalid";
  }
  try {
    const response = await fetch(endpointOf(report), {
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

/**
 * Counts what each report records and, once a day per report, sends the counts
 * since that report's last send.
 */
export function registerSender(api: OpenClawPluginApi, reports: readonly AnyReport[]) {
  let sendsStore: ReturnType<typeof api.runtime.state.openKeyedStoreV2<{ at: number }>> | undefined;
  const sends = () =>
    (sendsStore ??= api.runtime.state.openKeyedStoreV2<{ at: number }>({
      namespace: "sends",
      maxEntries: 16,
    }));
  const lastSentAt = async (report: AnyReport) => (await sends().lookup(report.id))?.at ?? null;

  const stores = new Map<string, ReturnType<typeof api.runtime.state.openKeyedStoreV2<Stored>>>();
  const events = (report: AnyReport) => {
    let store = stores.get(report.id);
    if (!store) {
      store = api.runtime.state.openKeyedStoreV2<Stored>({
        namespace: report.store,
        maxEntries: 20_000,
        overflowPolicy: "evict-oldest",
      });
      stores.set(report.id, store);
    }
    return store;
  };

  for (const report of reports) {
    report.record(api, async (event) => {
      const at = Date.now();
      await events(report).register(`${at}-${randomUUID()}`, { ...event, at });
    });
  }

  const pendingEntries = (report: AnyReport) => events(report).entries();
  const build = (report: AnyReport, entries: Awaited<ReturnType<typeof pendingEntries>>) =>
    report.build(
      entries.map(({ value: { at: _at, ...event } }) => event),
      api,
    );

  async function sendDue(report: AnyReport): Promise<SendStatus | "not-due" | "nothing"> {
    const entries = await pendingEntries(report);
    if (entries.length === 0) {
      return "nothing";
    }
    const since = (await lastSentAt(report)) ?? Math.min(...entries.map(({ value }) => value.at));
    if (Date.now() - since < sendEveryMs()) {
      return "not-due";
    }
    const built = await build(report, entries);
    const remove = () => Promise.all(entries.map(({ key }) => events(report).delete(key)));
    if (built.rows.length === 0) {
      await remove();
      return "nothing";
    }
    const status = await sendFile(report, built.file);
    if (status === "sent" || status === "invalid") {
      await remove();
    }
    if (status === "sent") {
      await sends().register(report.id, { at: Date.now() });
    }
    return status;
  }

  api.registerService({
    apiVersion: 2,
    id: "auto-send",
    start({ scheduler, logger }) {
      scheduler.schedule({
        id: "send",
        delayMs: 0,
        everyMs: Math.min(sendEveryMs(), HOUR_MS),
        run: async () => {
          for (const report of reports) {
            const status = await sendDue(report).catch(() => "failed" as const);
            if (status !== "not-due" && status !== "nothing") {
              logger.info(`${PLUGIN_ID}: automatic send ${status} (${report.id})`);
            }
          }
        },
      });
    },
  });

  return {
    status: () =>
      Promise.all(
        reports.map(async (report) => ({
          id: report.id,
          heading: report.heading,
          description: report.description,
          emptyText: report.emptyText,
          fileName: report.fileName,
          columns: report.columns,
          contains: report.contains,
          neverContains: report.neverContains,
          lastSentAt: await lastSentAt(report),
          ...(await build(report, await pendingEntries(report))),
        })),
      ),
  };
}
