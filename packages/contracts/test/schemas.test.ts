// Contract tests: the exported schemas compile with Ajv2020 (OAS 3.1 = JSON Schema 2020-12)
// and enforce the rules the Functions rely on.
import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { enrollRequestSchema, sessionRecordSchema } from "../src/index.js";

const spec = parse(
  readFileSync(new URL("../../../api/openapi.yaml", import.meta.url), "utf8"),
);
const example =
  spec.paths["/api/v1/records"].post.requestBody.content["application/json"]
    .examples["completed-blow-session"].value;

const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats.default(ajv);
const validateRecord = ajv.compile(sessionRecordSchema);
const validateEnroll = ajv.compile(enrollRequestSchema);

describe("SessionRecord", () => {
  it("accepts the contract example", () => {
    expect(validateRecord(example), JSON.stringify(validateRecord.errors)).toBe(
      true,
    );
  });

  it("accepts session_hour as produced by Date.toISOString()", () => {
    const hour = new Date(Date.UTC(2026, 10, 24, 13)).toISOString();
    expect(hour).toBe("2026-11-24T13:00:00.000Z");
    expect(validateRecord({ ...example, session_hour: hour })).toBe(true);
  });

  it("accepts a record without the optional rating", () => {
    const { rating: _omit, ...withoutRating } = example;
    expect(validateRecord(withoutRating)).toBe(true);
  });

  it("rejects unknown fields (additionalProperties: false)", () => {
    expect(validateRecord({ ...example, tenant_id: "x" })).toBe(false);
  });

  it("rejects a tenant in the body even if it looks valid", () => {
    expect(
      validateRecord({
        ...example,
        tid: "3f2b8c1e-5d4a-4b7e-9a10-1c2d3e4f5a6b",
      }),
    ).toBe(false);
  });

  it.each([
    ["event_id not a uuid", { event_id: "abc" }],
    ["session_hour with minutes", { session_hour: "2026-11-24T13:05:00Z" }],
    ["session_hour with offset", { session_hour: "2026-11-24T13:00:00+01:00" }],
    [
      "session_hour with real milliseconds",
      { session_hour: "2026-11-24T13:00:00.123Z" },
    ],
    ["duration_s too high", { duration_s: 1801 }],
    ["duration_s negative", { duration_s: -1 }],
    ["rating 0", { rating: 0 }],
    ["unknown age bracket", { age_bracket: "12-18" }],
    ["unknown mode", { mode: "shake" }],
    ["empty app_version", { app_version: "" }],
  ])("rejects %s", (_name, patch) => {
    expect(validateRecord({ ...example, ...patch })).toBe(false);
  });

  it("rejects a missing required field", () => {
    const { event_id: _omit, ...withoutId } = example;
    expect(validateRecord(withoutId)).toBe(false);
  });
});

describe("EnrollRequest", () => {
  it("accepts a well-formed setup code", () => {
    expect(validateEnroll({ setup_code: "K7QX-M2PA-9VND" })).toBe(true);
  });

  it.each([
    ["lowercase", { setup_code: "k7qx-m2pa-9vnd" }],
    ["extra field", { setup_code: "K7QX-M2PA-9VND", device_name: "x" }],
    ["missing", {}],
  ])("rejects %s", (_name, body) => {
    expect(validateEnroll(body)).toBe(false);
  });
});
