import { defineFeatureContract } from "openclaw/plugin-sdk/feature-contract";
import { Type } from "typebox";

export const PLUGIN_ID = "usage-telemetry";
export const PLUGIN_NAME = "Usage telemetry";

const Count = Type.Integer({ minimum: 0 });
const Text = Type.String();

const Report = Type.Object(
  {
    id: Text,
    heading: Text,
    description: Text,
    emptyText: Text,
    fileName: Text,
    columns: Type.Array(
      Type.Object(
        {
          key: Text,
          label: Text,
          numeric: Type.Optional(Type.Boolean()),
          code: Type.Optional(Type.Boolean()),
          help: Type.Optional(Text),
        },
        { additionalProperties: false },
      ),
    ),
    contains: Type.Array(Text),
    neverContains: Type.Array(Text),
    lastSentAt: Type.Union([Count, Type.Null()]),
    file: Text,
    rows: Type.Array(Type.Record(Text, Type.Union([Text, Type.Number(), Type.Null()]))),
    stats: Type.Array(Type.Object({ label: Text, value: Count }, { additionalProperties: false })),
    headline: Text,
    meta: Text,
  },
  { additionalProperties: false },
);

export const contract = defineFeatureContract({
  pluginId: PLUGIN_ID,
  operations: {
    status: {
      kind: "query",
      description: "Each report's counts waiting for the next daily send, and when it last sent.",
      input: Type.Object({}, { additionalProperties: false }),
      output: Type.Object({ reports: Type.Array(Report) }, { additionalProperties: false }),
    },
  },
  events: {},
});

export type UsageTelemetryContract = typeof contract;
