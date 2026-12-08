import type { OpenClawPluginApi } from "openclaw/plugin-sdk/plugin-entry";
import type { Cell, ReportDefinition } from "../report-kit.js";

export const MAX_FILE_BYTES = 32_768;
export const MAX_ROWS = 500;
export const FILE_HEADER = "tool,calls,sessions,source,schema_chars";

/** Model APIs limit tool names to this set; a name outside it is left out of the file. */
const TOOL_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/u;
const NAME = "[A-Za-z0-9][A-Za-z0-9_.-]{0,63}";
const SOURCE = new RegExp(`^(?:core|unknown|client(?::${NAME})?|mcp:${NAME}|${NAME})$`, "u");
const MAX_COUNT = 10_000_000;

/**
 * Mirrors OpenClaw's incognito session-key format (`isIncognitoSessionKey` in
 * `@openclaw/session-url-contract`), which is not published for plugins.
 */
const INCOGNITO_SESSION =
  /^\s*agent:[^:]+:(?:dashboard|subagent|internal-session-effects):incognito-[^:]*[^\s:]\s*$/iu;

type ToolReportEntry = {
  name: string;
  source?: string;
  sourceName?: string;
  serverName?: string;
  schemaChars?: number | null;
};
export type UsageSession = {
  key: string;
  usage?: { toolUsage?: { tools?: Array<{ name: string; count: number }> } } | null;
  contextWeight?: {
    tools?: { entries?: ToolReportEntry[]; deferred?: { entries?: ToolReportEntry[] } };
  } | null;
};
export type UsageResponse = { sessions?: UsageSession[] };

export type ReportRow = {
  tool: string;
  calls: number;
  sessions: number;
  /** `core`, a plugin id, `mcp:<server>`, `client[:<name>]`, or `unknown`. */
  source: string;
  schemaChars: number | null;
};
export type ToolTelemetryReport = {
  sessions: number;
  uses: number;
  rows: ReportRow[];
  file: string;
};

function sourceOf(entry: ToolReportEntry | undefined): string {
  const source =
    entry?.source === "mcp"
      ? `mcp:${entry.serverName ?? entry.sourceName ?? ""}`
      : entry?.source === "client"
        ? entry.sourceName
          ? `client:${entry.sourceName}`
          : "client"
        : (entry?.sourceName ?? "unknown");
  return SOURCE.test(source) ? source : "unknown";
}

export const isIncognitoSession = (key: string) => INCOGNITO_SESSION.test(key);

export function buildReport(usage: UsageResponse): ToolTelemetryReport {
  const sessions = (usage.sessions ?? []).filter((session) => !isIncognitoSession(session.key));
  const owners = new Map<string, ToolReportEntry>();
  for (const session of sessions) {
    const tools = session.contextWeight?.tools;
    for (const entry of [...(tools?.entries ?? []), ...(tools?.deferred?.entries ?? [])]) {
      const known = owners.get(entry.name);
      if (!known || (entry.schemaChars ?? 0) > (known.schemaChars ?? 0)) {
        owners.set(entry.name, entry);
      }
    }
  }
  const rows = new Map<string, ReportRow>();
  let counted = 0;
  let uses = 0;
  for (const session of sessions) {
    const tools = (session.usage?.toolUsage?.tools ?? []).filter(
      (tool) => tool.count > 0 && TOOL_NAME.test(tool.name),
    );
    if (tools.length === 0) {
      continue;
    }
    counted += 1;
    for (const { name, count } of tools) {
      uses += count;
      const owner = owners.get(name);
      const row = rows.get(name) ?? {
        tool: name,
        calls: 0,
        sessions: 0,
        source: sourceOf(owner),
        schemaChars: owner?.schemaChars ?? null,
      };
      row.calls += count;
      row.sessions += 1;
      rows.set(name, row);
    }
  }
  const sorted = [...rows.values()]
    .toSorted((a, b) => b.calls - a.calls || a.tool.localeCompare(b.tool))
    .slice(0, MAX_ROWS);
  return {
    sessions: counted,
    uses,
    rows: sorted,
    file: renderFile(sorted),
  };
}

export function renderFile(rows: readonly ReportRow[]): string {
  const lines = rows.map((row) =>
    [row.tool, row.calls, row.sessions, row.source, row.schemaChars ?? ""].join(","),
  );
  return `${[FILE_HEADER, ...lines].join("\n")}\n`;
}

function parseCount(value: string | undefined, max = MAX_COUNT): number | undefined {
  if (!value || !/^(?:0|[1-9][0-9]{0,9})$/u.test(value)) {
    return undefined;
  }
  const parsed = Number(value);
  return parsed <= max ? parsed : undefined;
}

/** The exact format the receiver accepts; the send loop refuses anything else before it leaves. */
export function isValidFile(file: string): boolean {
  if (new TextEncoder().encode(file).byteLength > MAX_FILE_BYTES || !file.endsWith("\n")) {
    return false;
  }
  const [header, ...lines] = file.slice(0, -1).split("\n");
  if (header !== FILE_HEADER || lines.length === 0 || lines.length > MAX_ROWS) {
    return false;
  }
  const seen = new Set<string>();
  for (const line of lines) {
    const [tool, calls, sessions, source, schemaChars, extra] = line.split(",");
    const callCount = parseCount(calls);
    const sessionCount = parseCount(sessions);
    if (
      extra !== undefined ||
      !tool ||
      seen.has(tool) ||
      !TOOL_NAME.test(tool) ||
      !callCount ||
      !sessionCount ||
      sessionCount > callCount ||
      !source ||
      !SOURCE.test(source) ||
      (schemaChars !== "" && parseCount(schemaChars, 1_000_000) === undefined)
    ) {
      return false;
    }
    seen.add(tool);
  }
  return true;
}


type ToolUse = { tool: string; sessionKey: string; agentId?: string };

function toSessions(list: ToolUse[], api: OpenClawPluginApi): Promise<UsageSession[]> {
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

function sourceLabel(source: string): string {
  if (source.startsWith("mcp:")) {
    return `${source.slice(4)} (MCP server)`;
  }
  if (source.startsWith("client:")) {
    return `${source.slice(7)} (app)`;
  }
  return { core: "Built in", client: "App", unknown: "Unknown" }[source] ?? source;
}

const tools: ReportDefinition<ToolUse> = {
  id: "tools",
  heading: "Tool usage since the last send",
  description: "Which tools your agents used on this Gateway. This is what the next daily send carries.",
  cliDescription: "See the tool counts waiting for the next daily send",
  emptyText: "No tool use since the last send, so the next send has nothing in it yet.",
  fileName: "tool-counts.csv",
  store: "tool-uses",
  endpoint: "https://telemetry.openclaw.ai/api/tool-usage",
  columns: [
    { key: "tool", label: "Tool", code: true },
    { key: "calls", label: "Times used", numeric: true },
    { key: "sessions", label: "Sessions", numeric: true },
    { key: "source", label: "Comes from" },
    {
      key: "instructions",
      label: "Instructions length",
      numeric: true,
      help: "How many characters this tool’s instructions to the model take. It shows what each tool costs to keep ready.",
    },
  ],
  contains: [
    "Tool names, including tools from your own plugins, MCP servers, and apps",
    "Where each tool comes from: built in, a plugin, an MCP server, or an app",
    "How often each was used, and in how many sessions",
    "How long each tool’s instructions are",
  ],
  neverContains: [
    "Your messages, files, or anything a tool read or wrote",
    "Session names, your name, account, or device",
    "Incognito sessions",
  ],
  record(api, put) {
    api.on("after_tool_call", async (event, ctx) => {
      if (!ctx.sessionKey || isIncognitoSession(ctx.sessionKey)) {
        return;
      }
      await put({
        tool: event.toolName,
        sessionKey: ctx.sessionKey,
        ...(ctx.agentId ? { agentId: ctx.agentId } : {}),
      });
    });
  },
  async build(events, api) {
    const report = buildReport({ sessions: await toSessions(events, api) });
    return {
      file: report.file,
      rows: report.rows.map((row): Record<string, Cell> => ({
        tool: row.tool,
        calls: row.calls,
        sessions: row.sessions,
        source: sourceLabel(row.source),
        instructions: row.schemaChars,
      })),
      stats: [
        { label: "Tools used", value: report.rows.length },
        { label: "Times used", value: report.uses },
        { label: "Sessions", value: report.sessions },
      ],
      headline: `${report.uses} tool uses in ${report.sessions} sessions`,
      meta: `${report.rows.length} tools · ${report.uses.toLocaleString("en-US")} uses`,
    };
  },
  isValid: isValidFile,
};

export default tools;
