import { defineFeatureContract } from "openclaw/plugin-sdk/feature-contract";
import { Type } from "typebox";
import { MAX_FILE_BYTES } from "./report.js";

const SentAt = Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]);

export const contract = defineFeatureContract({
  pluginId: "tool-telemetry",
  operations: {
    status: {
      kind: "query",
      description: "When this Gateway last sent its tool counts.",
      input: Type.Object({}, { additionalProperties: false }),
      output: Type.Object({ lastSentAt: SentAt }, { additionalProperties: false }),
    },
    send: {
      kind: "action",
      description: "Post the reviewed tool-count file once to the OpenClaw team.",
      input: Type.Object(
        { file: Type.String({ minLength: 1, maxLength: MAX_FILE_BYTES }) },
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

export type ToolTelemetryContract = typeof contract;
