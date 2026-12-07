import { writeFile } from "node:fs/promises";
import type { FeatureOutput } from "openclaw/plugin-sdk/feature-contract";
import type { GatewayRpcOpts } from "openclaw/plugin-sdk/gateway-runtime";
import type { OpenClawPluginApi } from "openclaw/plugin-sdk/plugin-entry";
import { defaultRuntime } from "openclaw/plugin-sdk/runtime-env";
import { isRecord } from "openclaw/plugin-sdk/string-coerce-runtime";
import { PLUGIN_ID, PLUGIN_NAME, type UsageTelemetryContract } from "./contract.js";

type CliContext = Parameters<Parameters<OpenClawPluginApi["registerCli"]>[0]>[0];
type Status = FeatureOutput<UsageTelemetryContract, "status">;

async function loadStatus(opts: GatewayRpcOpts): Promise<Status> {
  const { callGatewayFromCli } = await import("openclaw/plugin-sdk/gateway-runtime");
  const result = await callGatewayFromCli(
    "plugins.sessionAction",
    opts,
    { pluginId: PLUGIN_ID, actionId: "status", payload: { report: "tools" } },
    { progress: !opts.json, scopes: ["operator.read"] },
  );
  if (!isRecord(result) || result.ok !== true) {
    throw new Error(
      `${PLUGIN_NAME} isn't turned on for this Gateway. Run openclaw plugins enable ${PLUGIN_ID}, then try again.`,
    );
  }
  return result.result as Status;
}

function printStatus({ lastSentAt, report }: Status): void {
  defaultRuntime.log(
    lastSentAt
      ? `Last sent ${new Date(lastSentAt).toLocaleString()}. Counts are sent once a day.`
      : "Not sent yet. Counts are sent once a day.",
  );
  if (report.rows.length === 0) {
    defaultRuntime.log("No tool use since the last send, so the next send has nothing in it yet.");
    return;
  }
  defaultRuntime.log(
    `Waiting for the next send: ${report.uses} tool uses in ${report.sessions} sessions.`,
  );
  defaultRuntime.log("");
  defaultRuntime.log("This is the exact file the next send would post:");
  defaultRuntime.log("");
  defaultRuntime.log(report.file.trimEnd());
  defaultRuntime.log("");
}

async function run(action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (error) {
    defaultRuntime.error(error instanceof Error ? error.message : String(error));
    defaultRuntime.exit(1);
  }
}

export async function registerUsageTelemetryCli({ program }: CliContext): Promise<void> {
  const { addGatewayClientOptions } = await import("openclaw/plugin-sdk/gateway-runtime");
  const root = program
    .command(PLUGIN_ID)
    .description(`See the usage counts this Gateway sends to the OpenClaw team (${PLUGIN_NAME})`);
  const command = addGatewayClientOptions(
    root.command("tools").description("See the tool counts waiting for the next daily send"),
  )
    .option("--json", "Emit JSON", false)
    .action((opts: GatewayRpcOpts) =>
      run(async () => {
        const status = await loadStatus(opts);
        if (opts.json) {
          defaultRuntime.writeJson(status);
          return;
        }
        printStatus(status);
        defaultRuntime.log(`To stop sending, run: openclaw plugins disable ${PLUGIN_ID}`);
      }),
    );

  addGatewayClientOptions(
    command.command("save <path>").description("Save the exact file the next send would post"),
  ).action((path: string, opts: GatewayRpcOpts) =>
    run(async () => {
      const { report } = await loadStatus(opts);
      await writeFile(path, report.file, { flag: "wx" });
      defaultRuntime.log(`Saved to ${path}.`);
    }),
  );
}
