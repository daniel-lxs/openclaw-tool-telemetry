import { writeFile } from "node:fs/promises";
import { defaultRuntime } from "openclaw/plugin-sdk/runtime-env";
import { isRecord } from "openclaw/plugin-sdk/string-coerce-runtime";
import { PLUGIN_ID, PLUGIN_NAME } from "./contract.js";
import { buildReport, REPORT_DAYS, USAGE_REQUEST, } from "./report.js";
async function call(method, opts, params, scope) {
    const { callGatewayFromCli } = await import("openclaw/plugin-sdk/gateway-runtime");
    return callGatewayFromCli(method, opts, params, { progress: !opts.json, scopes: [scope] });
}
async function loadReport(opts) {
    const usage = await call("sessions.usage", opts, USAGE_REQUEST, "operator.read");
    return buildReport((isRecord(usage) ? usage : {}));
}
async function send(opts, file) {
    const result = await call("plugins.sessionAction", opts, { pluginId: PLUGIN_ID, actionId: "send", payload: { report: "tools", file } }, "operator.write");
    if (!isRecord(result) || result.ok !== true) {
        throw new Error(`${PLUGIN_NAME} isn't turned on for this Gateway. Run openclaw plugins enable ${PLUGIN_ID}, then try again.`);
    }
    return result.result;
}
function printReport(report) {
    defaultRuntime.log(`Tool usage: ${report.uses} tool uses in ${report.sessions} sessions over the last ${REPORT_DAYS} days.`);
    if (report.counting) {
        defaultRuntime.log("Your most recent sessions are still being counted. Check again in a minute.");
    }
    defaultRuntime.log("");
    defaultRuntime.log("This is the exact file Send would post:");
    defaultRuntime.log("");
    defaultRuntime.log(report.file.trimEnd());
    defaultRuntime.log("");
}
function sendOutcome(result) {
    switch (result.status) {
        case "sent":
            return "Sent. Thank you. Nothing else is sent unless you send again.";
        case "rate-limited":
            return "Couldn't send right now. Try again in a minute.";
        default:
            return "Couldn't send. Try again later.";
    }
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
        .description(`Review usage counts and send them to the OpenClaw team (${PLUGIN_NAME})`);
    const command = addGatewayClientOptions(root.command("tools").description("Review which tools your agents used, and send those counts"))
        .option("--json", "Emit JSON", false)
        .action((opts) => run(async () => {
        const report = await loadReport(opts);
        if (opts.json) {
            defaultRuntime.writeJson(report);
            return;
        }
        printReport(report);
        defaultRuntime.log(`To send it, run: openclaw ${PLUGIN_ID} tools send`);
    }));
    const sub = (name, description) => addGatewayClientOptions(command.command(name).description(description));
    sub("save <path>", "Save the exact file Send would post").action((path, opts) => run(async () => {
        const report = await loadReport(opts);
        await writeFile(path, report.file, { flag: "wx" });
        defaultRuntime.log(`Saved to ${path}. Nothing was sent.`);
    }));
    sub("send", "Show the file, then send it once after you confirm")
        .option("--yes", "Send without asking", false)
        .action((opts) => run(async () => {
        const report = await loadReport(opts);
        if (report.rows.length === 0) {
            defaultRuntime.log("No tool use in the last 30 days, so there's nothing to send yet.");
            return;
        }
        printReport(report);
        if (!opts.yes) {
            if (!process.stdin.isTTY || !process.stdout.isTTY) {
                throw new Error("Sending needs your confirmation. Run it again with --yes to send without asking.");
            }
            const { createClackPrompter } = await import("openclaw/plugin-sdk/setup-runtime");
            const confirmed = await createClackPrompter().confirm({
                message: "Send this file to the OpenClaw team? It carries no name or ID, so it can't be removed later.",
                initialValue: false,
            });
            if (!confirmed) {
                defaultRuntime.log("Nothing was sent.");
                return;
            }
        }
        const result = await send(opts, report.file);
        defaultRuntime.log(sendOutcome(result));
        if (result.status !== "sent") {
            defaultRuntime.exit(1);
        }
    }));
}
