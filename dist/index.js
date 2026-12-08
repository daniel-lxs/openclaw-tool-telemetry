import { defineFeaturePlugin } from "openclaw/plugin-sdk/feature-plugin";
import { contract, PLUGIN_ID, PLUGIN_NAME } from "./contract.js";
import { REPORTS } from "./report/index.js";
import { registerSender } from "./sender.js";
export default defineFeaturePlugin({
    contract,
    name: PLUGIN_NAME,
    description: "Sends tool usage counts from your agents to the OpenClaw team once a day",
    setup(api) {
        api.registerCli(async (context) => {
            const { registerUsageTelemetryCli } = await import("./cli.js");
            await registerUsageTelemetryCli(context);
        }, {
            descriptors: [
                {
                    name: PLUGIN_ID,
                    description: "See the usage counts this Gateway sends to the OpenClaw team",
                    hasSubcommands: true,
                },
            ],
        });
        const sender = registerSender(api, REPORTS);
        return {
            status: async () => ({ reports: await sender.status() }),
        };
    },
});
