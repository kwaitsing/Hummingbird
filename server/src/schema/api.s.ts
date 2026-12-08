import { t } from "urn-development-pack";

export const outputTypes = [
  "vibrate",
  "rotate",
  "oscillate",
  "constrict",
  "spray",
  "temperature",
  "led",
  "position",
  "hw_position_with_duration",
];

// PATCH /api/channels/:id. At least one field (checked by the handler). The description's code-point limit and
// character rules are checked by parseHubDescription; maxLength here only bounds the UTF-16 length.
export const channelPatchBody = t.Object(
  {
    name: t.Optional(t.String({ minLength: 1, maxLength: 64 })),
    description: t.Optional(t.String({ maxLength: 1000 })),
  },
  { additionalProperties: false },
);

export const createChannelBody = t.Object(
  {
    name: t.String({ minLength: 1, maxLength: 64 }),
    kind: t.Optional(t.Union([t.Literal("direct"), t.Literal("hub"), t.Literal("index")])),
  },
  { additionalProperties: false },
);

export const rotateBody = t.Object(
  { which: t.Union([t.Literal("controller"), t.Literal("device")]) },
  { additionalProperties: false },
);

export const outputBody = t.Object(
  {
    feature: t.Integer({ minimum: 0 }),
    output: t.Union(outputTypes.map(outputType => t.Literal(outputType))),
    value: t.Integer(),
    duration: t.Optional(t.Integer({ minimum: 0 })),
  },
  { additionalProperties: false },
);
