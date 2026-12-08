import type { OpenClawPluginApi } from "openclaw/plugin-sdk/plugin-entry";

export type Cell = string | number | null;

export type Column = {
  key: string;
  label: string;
  numeric?: boolean;
  code?: boolean;
  help?: string;
};

/** What a report's counts look like right now: the exact file, plus what the page and CLI show. */
export type BuiltReport = {
  file: string;
  rows: Array<Record<string, Cell>>;
  stats: Array<{ label: string; value: number }>;
  /** Completes "Waiting for the next send: …". */
  headline: string;
  /** Shown after "Since the last send · " above the table. */
  meta: string;
};

/**
 * One report, described in one file under `src/report/`. The shared send loop,
 * the Control UI page and the CLI read everything they need from here.
 */
export type ReportDefinition<Event> = {
  id: string;
  heading: string;
  description: string;
  cliDescription: string;
  emptyText: string;
  fileName: string;
  /** Plugin-state namespace holding counted events until they are sent. */
  store: string;
  endpoint: string;
  columns: Column[];
  contains: string[];
  neverContains: string[];
  record: (api: OpenClawPluginApi, put: (event: Event) => Promise<void>) => void;
  build: (events: Event[], api: OpenClawPluginApi) => Promise<BuiltReport>;
  isValid: (file: string) => boolean;
};

export type AnyReport = ReportDefinition<any>;
