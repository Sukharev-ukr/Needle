// Consumers import the built package, not src. This fails if `npm install` did not build dist.
import { describe, expect, it } from "vitest";
import { contractVersion, sessionRecordSchema } from "@nova/contracts";

describe("@nova/contracts package entry", () => {
  it("resolves the built dist output", () => {
    expect(contractVersion).toMatch(/^\d+\.\d+\.\d+$/);
    expect(sessionRecordSchema.$schema).toBe(
      "https://json-schema.org/draft/2020-12/schema",
    );
  });
});
