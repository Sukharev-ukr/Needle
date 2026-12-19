import { beforeAll, describe, expect, it } from "vitest";
import { HttpRequest, InvocationContext } from "@azure/functions";
import {
  createVerifier,
  generateLocalKeyPair,
  issueToken,
  localKeySource,
  localSigner,
} from "@nova/auth";
import { createRecordsGuard } from "../src/index.js";
import { withGuard } from "../src/functions.js";

const ISS = "https://nova.test";
const AUD = "nova-api";
const TENANT = "a0000000-0000-4000-8000-000000000001";
let token: string;
let guard: ReturnType<typeof createRecordsGuard>;

beforeAll(async () => {
  const { privateJwk, publicJwk } = await generateLocalKeyPair();
  guard = createRecordsGuard(
    createVerifier({
      issuer: ISS,
      audience: AUD,
      keys: localKeySource([publicJwk]),
    }),
  );
  ({ token } = await issueToken(localSigner(privateJwk), {
    issuer: ISS,
    audience: AUD,
    subject: TENANT,
    tenantId: TENANT,
    scopes: ["records:write"],
    ttlSeconds: 600,
  }));
});

const body = {
  event_id: "3f2b8c1e-5d4a-4b7e-9a10-1c2d3e4f5a6b",
  age_bracket: "5-8",
  mode: "tap",
  completed: false,
  duration_s: 12,
  app_version: "0.1.0",
  session_hour: "2026-11-24T13:00:00Z",
};

const request = (auth: string, json: unknown) =>
  new HttpRequest({
    method: "POST",
    url: "http://localhost/api/v1/records",
    headers: { authorization: auth, "content-type": "application/json" },
    body: { string: JSON.stringify(json) },
  });

describe("withGuard (Azure Functions v4)", () => {
  it("calls the handler with the parsed body and verified tenant", async () => {
    let seen: unknown;
    const handler = withGuard(guard, async ({ body: b, auth }) => {
      seen = { tenant: auth.tenantId, mode: b.mode };
      return { status: 202 };
    });
    const res = await handler(
      request(`Bearer ${token}`, body),
      new InvocationContext(),
    );
    expect(res).toEqual({ status: 202 });
    expect(seen).toEqual({ tenant: TENANT, mode: "tap" });
  });

  it("answers rejections itself and never calls the handler", async () => {
    let called = false;
    const handler = withGuard(guard, async () => {
      called = true;
      return { status: 202 };
    });
    const res = await handler(
      request("Bearer nope", body),
      new InvocationContext({ logHandler: () => {} }),
    );
    expect(called).toBe(false);
    expect(res.status).toBe(401);
    expect(res.jsonBody).toMatchObject({ code: "invalid_token" });
    expect(
      (res.headers as Record<string, string>)["WWW-Authenticate"],
    ).toContain("invalid_token");
  });

  it("400 with pointers through the adapter", async () => {
    const handler = withGuard(guard, async () => ({ status: 202 }));
    const res = await handler(
      request(`Bearer ${token}`, { ...body, duration_s: -1 }),
      new InvocationContext({ logHandler: () => {} }),
    );
    expect(res.status).toBe(400);
    expect(res.jsonBody).toMatchObject({
      errors: [{ pointer: "/duration_s" }],
    });
  });
});
