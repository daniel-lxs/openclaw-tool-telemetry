import { defineFeatureContract } from "openclaw/plugin-sdk/feature-contract";
import { Type } from "typebox";
import { MAX_FILE_BYTES } from "./report.js";

export const PLUGIN_ID = "usage-telemetry";
export const PLUGIN_NAME = "Usage telemetry";

const Report = Type.Literal("tools");
const SentAt = Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]);

export const contract = defineFeatureContract({
  pluginId: PLUGIN_ID,
  operations: {
    status: {
      kind: "query",
      description: "When this Gateway last sent a report.",
      input: Type.Object({ report: Report }, { additionalProperties: false }),
      output: Type.Object({ lastSentAt: SentAt }, { additionalProperties: false }),
    },
    send: {
      kind: "action",
      description: "Post a reviewed report file once to the OpenClaw team.",
      input: Type.Object(
        { report: Report, file: Type.String({ minLength: 1, maxLength: MAX_FILE_BYTES }) },
        { additionalProperties: false },
      ),
      output: Type.Object(
        {
          status: Type.Union([
            Type.Literal("sent"),
            Type.Literal("invalid"),
            Type.Literal("rate-limited"),
            Type.Literal("failed"),
          ]),
          lastSentAt: SentAt,
        },
        { additionalProperties: false },
      ),
    },
  },
  events: {},
});

export type UsageTelemetryContract = typeof contract;
export type ReportKind = "tools";
