import { defineFeaturePlugin } from "openclaw/plugin-sdk/feature-plugin";
import { registerAutoSend } from "./auto.js";
import { contract, PLUGIN_ID, PLUGIN_NAME } from "./contract.js";
import { sendFile } from "./send.js";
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
                    description: "Review usage counts and send them to the OpenClaw team",
                    hasSubcommands: true,
                },
            ],
        });
        let store;
        const sends = () => (store ??= api.runtime.state.openKeyedStoreV2({
            namespace: "sends",
            maxEntries: 16,
        }));
        const lastSentAt = async (report) => (await sends().lookup(report))?.at ?? null;
        registerAutoSend(api, () => lastSentAt("tools"), (at) => sends().register("tools", { at }));
        return {
            status: async ({ report }) => ({ lastSentAt: await lastSentAt(report) }),
            async send({ report, file }) {
                const status = await sendFile(report, file);
                if (status !== "sent") {
                    return { status, lastSentAt: await lastSentAt(report) };
                }
                const at = Date.now();
                await sends().register(report, { at });
                return { status, lastSentAt: at };
            },
        };
    },
});
