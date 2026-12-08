import { writeFile } from "node:fs/promises";
import { defaultRuntime } from "openclaw/plugin-sdk/runtime-env";
import { isRecord } from "openclaw/plugin-sdk/string-coerce-runtime";
import { PLUGIN_ID, PLUGIN_NAME } from "./contract.js";
import { REPORTS } from "./report/index.js";
async function loadStatus(id, opts) {
    const { callGatewayFromCli } = await import("openclaw/plugin-sdk/gateway-runtime");
    const result = await callGatewayFromCli("plugins.sessionAction", opts, { pluginId: PLUGIN_ID, actionId: "status", payload: {} }, { progress: !opts.json, scopes: ["operator.read"] });
    if (!isRecord(result) || result.ok !== true) {
        throw new Error(`${PLUGIN_NAME} isn't turned on for this Gateway. Run openclaw plugins enable ${PLUGIN_ID}, then try again.`);
    }
    const status = result.result.reports.find((report) => report.id === id);
    if (!status) {
        throw new Error(`This Gateway's ${PLUGIN_NAME} has no "${id}" report. Update the plugin, then try again.`);
    }
    return status;
}
function printStatus({ lastSentAt, rows, headline, emptyText, file }) {
    defaultRuntime.log(lastSentAt
        ? `Last sent ${new Date(lastSentAt).toLocaleString()}. Counts are sent once a day.`
        : "Not sent yet. Counts are sent once a day.");
    if (rows.length === 0) {
        defaultRuntime.log(emptyText);
        return;
    }
    defaultRuntime.log(`Waiting for the next send: ${headline}.`);
    defaultRuntime.log("");
    defaultRuntime.log("This is the exact file the next send would post:");
    defaultRuntime.log("");
    defaultRuntime.log(file.trimEnd());
    defaultRuntime.log("");
}
async function run(action) {
    try {
        await action();
    }
    catch (error) {
        defaultRuntime.error(error instanceof Error ? error.message : String(error));
        defaultRuntime.exit(1);
    }
}
export async function registerUsageTelemetryCli({ program }) {
    const { addGatewayClientOptions } = await import("openclaw/plugin-sdk/gateway-runtime");
    const root = program
        .command(PLUGIN_ID)
        .description(`See the usage counts this Gateway sends to the OpenClaw team (${PLUGIN_NAME})`);
    for (const report of REPORTS) {
        const command = addGatewayClientOptions(root.command(report.id).description(report.cliDescription))
            .option("--json", "Emit JSON", false)
            .action((opts) => run(async () => {
            const status = await loadStatus(report.id, opts);
            if (opts.json) {
                defaultRuntime.writeJson(status);
                return;
            }
            printStatus(status);
            defaultRuntime.log(`To stop sending, run: openclaw plugins disable ${PLUGIN_ID}`);
        }));
        addGatewayClientOptions(command.command("save <path>").description("Save the exact file the next send would post")).action((path, opts) => run(async () => {
            const { file } = await loadStatus(report.id, opts);
            await writeFile(path, file, { flag: "wx" });
            defaultRuntime.log(`Saved to ${path}.`);
        }));
    }
}
