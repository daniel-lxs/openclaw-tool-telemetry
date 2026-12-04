import { defineFeaturePlugin } from "openclaw/plugin-sdk/feature-plugin";
import { contract } from "./contract.js";
import { TOOL_TELEMETRY_NAME } from "./name.js";
import { sendFile } from "./send.js";

export default defineFeaturePlugin({
  contract,
  name: TOOL_TELEMETRY_NAME,
  description: "See which tools your agents use and send those counts to the OpenClaw team",
  setup(api) {
    api.registerCli(
      async (context) => {
        const { registerToolTelemetryCli } = await import("./cli.js");
        await registerToolTelemetryCli(context);
      },
      {
        descriptors: [
          {
            name: "tool-telemetry",
            description: "Review your tool counts and send them to the OpenClaw team",
            hasSubcommands: true,
          },
        ],
      },
    );
    let store: ReturnType<typeof api.runtime.state.openKeyedStoreV2<{ at: number }>> | undefined;
    const sends = () =>
      (store ??= api.runtime.state.openKeyedStoreV2<{ at: number }>({
        namespace: "sends",
        maxEntries: 1,
      }));
    const lastSentAt = async () => (await sends().lookup("last"))?.at ?? null;
    return {
      status: async () => ({ lastSentAt: await lastSentAt() }),
      async send({ file }) {
        const status = await sendFile(file);
        if (status !== "sent") {
          return { status, lastSentAt: await lastSentAt() };
        }
        const at = Date.now();
        await sends().register("last", { at });
        return { status, lastSentAt: at };
      },
    };
  },
});
