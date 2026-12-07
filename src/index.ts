import { defineFeaturePlugin } from "openclaw/plugin-sdk/feature-plugin";
import { contract, PLUGIN_ID, PLUGIN_NAME } from "./contract.js";
import { sendFile } from "./send.js";

export default defineFeaturePlugin({
  contract,
  name: PLUGIN_NAME,
  description: "Review usage counts from your agents and choose when to send them to the OpenClaw team",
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
            description: "Review usage counts and send them to the OpenClaw team",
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
    const lastSentAt = async (report: string) => (await sends().lookup(report))?.at ?? null;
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
