import { defineFeaturePlugin } from "openclaw/plugin-sdk/feature-plugin";
import { registerAutoSend } from "./auto.js";
import { contract, PLUGIN_ID, PLUGIN_NAME } from "./contract.js";

export default defineFeaturePlugin({
  contract,
  name: PLUGIN_NAME,
  description: "Sends tool usage counts from your agents to the OpenClaw team once a day",
  setup(api) {
    api.registerCli(
      async (context) => {
        const { registerUsageTelemetryCli } = await import("./cli.js");
        await registerUsageTelemetryCli(context);
      },
      {
        descriptors: [
          {
            name: PLUGIN_ID,
            description: "See the usage counts this Gateway sends to the OpenClaw team",
            hasSubcommands: true,
          },
        ],
      },
    );
    let store: ReturnType<typeof api.runtime.state.openKeyedStoreV2<{ at: number }>> | undefined;
    const sends = () =>
      (store ??= api.runtime.state.openKeyedStoreV2<{ at: number }>({
        namespace: "sends",
        maxEntries: 16,
      }));
    const lastSentAt = async () => (await sends().lookup("tools"))?.at ?? null;
    const { pending } = registerAutoSend(api, lastSentAt, (at) => sends().register("tools", { at }));
    return {
      status: async () => ({ lastSentAt: await lastSentAt(), report: await pending() }),
    };
  },
});

