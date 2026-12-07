import { defineFeatureContract } from "openclaw/plugin-sdk/feature-contract";
import { Type } from "typebox";

export const PLUGIN_ID = "usage-telemetry";
export const PLUGIN_NAME = "Usage telemetry";

const Count = Type.Integer({ minimum: 0 });

export const contract = defineFeatureContract({
  pluginId: PLUGIN_ID,
  operations: {
    status: {
      kind: "query",
      description: "The tool counts waiting for the next daily send, and when this Gateway last sent.",
      input: Type.Object({ report: Type.Literal("tools") }, { additionalProperties: false }),
      output: Type.Object(
        {
          lastSentAt: Type.Union([Count, Type.Null()]),
          report: Type.Object(
            {
              sessions: Count,
              uses: Count,
              rows: Type.Array(
                Type.Object(
                  {
                    tool: Type.String(),
                    calls: Count,
                    sessions: Count,
                    source: Type.String(),
                    schemaChars: Type.Union([Count, Type.Null()]),
                  },
                  { additionalProperties: false },
                ),
              ),
              file: Type.String(),
            },
            { additionalProperties: false },
          ),
        },
        { additionalProperties: false },
      ),
    },
  },
  events: {},
});

export type UsageTelemetryContract = typeof contract;
export type ReportKind = "tools";
