export const REPORT_DAYS = 30;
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
const INCOGNITO_SESSION = /^\s*agent:[^:]+:(?:dashboard|subagent|internal-session-effects):incognito-[^:]*[^\s:]\s*$/iu;
function sourceOf(entry) {
    const source = entry?.source === "mcp"
        ? `mcp:${entry.serverName ?? entry.sourceName ?? ""}`
        : entry?.source === "client"
            ? entry.sourceName
                ? `client:${entry.sourceName}`
                : "client"
            : (entry?.sourceName ?? "unknown");
    return SOURCE.test(source) ? source : "unknown";
}
export const isIncognitoSession = (key) => INCOGNITO_SESSION.test(key);
export function buildReport(usage) {
    const sessions = (usage.sessions ?? []).filter((session) => !isIncognitoSession(session.key));
    const owners = new Map();
    for (const session of sessions) {
        const tools = session.contextWeight?.tools;
        for (const entry of [...(tools?.entries ?? []), ...(tools?.deferred?.entries ?? [])]) {
            const known = owners.get(entry.name);
            if (!known || (entry.schemaChars ?? 0) > (known.schemaChars ?? 0)) {
                owners.set(entry.name, entry);
            }
        }
    }
    const rows = new Map();
    let counted = 0;
    let uses = 0;
    for (const session of sessions) {
        const tools = (session.usage?.toolUsage?.tools ?? []).filter((tool) => tool.count > 0 && TOOL_NAME.test(tool.name));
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
        counting: Boolean(usage.cacheStatus && usage.cacheStatus.status !== "fresh"),
    };
}
export function renderFile(rows) {
    const lines = rows.map((row) => [row.tool, row.calls, row.sessions, row.source, row.schemaChars ?? ""].join(","));
    return `${[FILE_HEADER, ...lines].join("\n")}\n`;
}
function parseCount(value, max = MAX_COUNT) {
    if (!value || !/^(?:0|[1-9][0-9]{0,9})$/u.test(value)) {
        return undefined;
    }
    const parsed = Number(value);
    return parsed <= max ? parsed : undefined;
}
/** The exact format the receiver accepts; Send refuses anything else before it leaves. */
export function isValidFile(file) {
    if (new TextEncoder().encode(file).byteLength > MAX_FILE_BYTES || !file.endsWith("\n")) {
        return false;
    }
    const [header, ...lines] = file.slice(0, -1).split("\n");
    if (header !== FILE_HEADER || lines.length === 0 || lines.length > MAX_ROWS) {
        return false;
    }
    const seen = new Set();
    for (const line of lines) {
        const [tool, calls, sessions, source, schemaChars, extra] = line.split(",");
        const callCount = parseCount(calls);
        const sessionCount = parseCount(sessions);
        if (extra !== undefined ||
            !tool ||
            seen.has(tool) ||
            !TOOL_NAME.test(tool) ||
            !callCount ||
            !sessionCount ||
            sessionCount > callCount ||
            !source ||
            !SOURCE.test(source) ||
            (schemaChars !== "" && parseCount(schemaChars, 1_000_000) === undefined)) {
            return false;
        }
        seen.add(tool);
    }
    return true;
}
/** One request shape for the page and the CLI, both with the caller's own access. */
export const USAGE_REQUEST = {
    range: "30d",
    mode: "utc",
    agentScope: "all",
    limit: 20_000,
    includeContextWeight: true,
};
