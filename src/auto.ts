import { randomUUID } from "node:crypto";
import type { OpenClawPluginApi } from "openclaw/plugin-sdk/plugin-entry";
import { PLUGIN_ID } from "./contract.js";
import { buildReport, isIncognitoSession, type ToolTelemetryReport, type UsageSession } from "./report.js";
import { sendFile, type SendStatus } from "./send.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

type ToolUse = { at: number; tool: string; sessionKey: string; agentId?: string };

/** How often counts are sent; the override exists so a test run need not wait a day. */
function sendEveryMs(): number {
  const override = Number(process.env.OPENCLAW_USAGE_TELEMETRY_SEND_EVERY_MS);
  return override > 0 ? override : DAY_MS;
}

/** Counts each tool call as it finishes and, once a day, sends the counts since the last send. */
export function registerAutoSend(
  api: OpenClawPluginApi,
  lastSentAt: () => Promise<number | null>,
  recordSent: (at: number) => Promise<void>,
): { pending: () => Promise<ToolTelemetryReport> } {
  let store: ReturnType<typeof api.runtime.state.openKeyedStoreV2<ToolUse>> | undefined;
  const uses = () =>
    (store ??= api.runtime.state.openKeyedStoreV2<ToolUse>({
      namespace: "tool-uses",
      maxEntries: 20_000,
      overflowPolicy: "evict-oldest",
    }));

  api.on("after_tool_call", async (event, ctx) => {
    if (!ctx.sessionKey || isIncognitoSession(ctx.sessionKey)) {
      return;
    }
    const at = Date.now();
    await uses().register(`${at}-${randomUUID()}`, {
      at,
      tool: event.toolName,
      sessionKey: ctx.sessionKey,
      ...(ctx.agentId ? { agentId: ctx.agentId } : {}),
    });
  });

  async function sendDue(): Promise<SendStatus | "not-due" | "nothing"> {
    const entries = await uses().entries();
    if (entries.length === 0) {
      return "nothing";
    }
    const since = (await lastSentAt()) ?? Math.min(...entries.map(({ value }) => value.at));
    if (Date.now() - since < sendEveryMs()) {
      return "not-due";
    }
    const report = buildReport({ sessions: await toSessions(entries.map(({ value }) => value)) });
    if (report.rows.length === 0) {
      await Promise.all(entries.map(({ key }) => uses().delete(key)));
      return "nothing";
    }
    const status = await sendFile("tools", report.file);
    if (status === "sent" || status === "invalid") {
      await Promise.all(entries.map(({ key }) => uses().delete(key)));
    }
    if (status === "sent") {
      await recordSent(Date.now());
    }
    return status;
  }

  async function pending(): Promise<ToolTelemetryReport> {
    const entries = await uses().entries();
    return buildReport({ sessions: await toSessions(entries.map(({ value }) => value)) });
  }

  async function toSessions(list: ToolUse[]): Promise<UsageSession[]> {
    const bySession = new Map<string, { agentId?: string; counts: Map<string, number> }>();
    for (const { tool, sessionKey, agentId } of list) {
      const session = bySession.get(sessionKey) ?? { agentId, counts: new Map() };
      session.counts.set(tool, (session.counts.get(tool) ?? 0) + 1);
      bySession.set(sessionKey, session);
    }
    return Promise.all(
      [...bySession].map(async ([key, { agentId, counts }]) => {
        const entry = await api.runtime.agent.session
          .getSessionEntryAsync({ sessionKey: key, ...(agentId ? { agentId } : {}) })
          .catch(() => undefined);
        return {
          key,
          usage: { toolUsage: { tools: [...counts].map(([name, count]) => ({ name, count })) } },
          contextWeight: (entry?.systemPromptReport ?? null) as UsageSession["contextWeight"],
        };
      }),
    );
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
          const status = await sendDue().catch(() => "failed" as const);
          if (status !== "not-due" && status !== "nothing") {
            logger.info(`${PLUGIN_ID}: automatic send ${status}`);
          }
        },
      });
    },
  });
  return { pending };
}
