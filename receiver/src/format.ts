export const MAX_FILE_BYTES = 32_768;
export const MAX_ROWS = 500;
export const FILE_HEADER = "tool,calls,sessions,source,schema_chars";

/** Model APIs limit tool names to this set; the plugin leaves other names out of the file. */
const TOOL_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/u;
const NAME = "[A-Za-z0-9][A-Za-z0-9_.-]{0,63}";
const SOURCE = new RegExp(`^(?:core|unknown|client(?::${NAME})?|mcp:${NAME}|${NAME})$`, "u");
const MAX_COUNT = 10_000_000;

function parseCount(value: string | undefined, max = MAX_COUNT): number | undefined {
  if (!value || !/^(?:0|[1-9][0-9]{0,9})$/u.test(value)) {
    return undefined;
  }
  const parsed = Number(value);
  return parsed <= max ? parsed : undefined;
}

/** The exact file the plugin sends (its `isValidFile`); anything else is refused. */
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
