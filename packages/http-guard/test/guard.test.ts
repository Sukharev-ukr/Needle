import { beforeAll, describe, expect, it } from "vitest";
import {
  createVerifier,
  generateLocalKeyPair,
  issueToken,
  localKeySource,
  localSigner,
  RevocationUnavailableError,
  type Signer,
  type Verifier,
} from "@nova/auth";
import {
  createRecordsGuard,
  isJsonContentType,
  MAX_ERRORS,
  type GuardResult,
  type RejectEvent,
} from "../src/index.js";
import type { SessionRecord } from "@nova/contracts";

const ISS = "https://nova.test";
const AUD = "nova-api";
const TENANT = "a0000000-0000-4000-8000-000000000001";
const URL_ = "http://localhost/api/v1/records";

const record = (overrides: Record<string, unknown> = {}) => ({
  event_id: "3f2b8c1e-5d4a-4b7e-9a10-1c2d3e4f5a6b",
  age_bracket: "9-12",
  mode: "blow",
  completed: true,
  duration_s: 170,
  rating: 4,
  app_version: "0.1.0",
  session_hour: "2026-11-24T13:00:00.000Z",
  ...overrides,
});

let signer: Signer;
let verifier: Verifier;
let token: string;

const tokenWith = async (scopes: string[]) =>
  (
    await issueToken(signer, {
      issuer: ISS,
      audience: AUD,
      subject: TENANT,
      tenantId: TENANT,
      scopes,
      ttlSeconds: 600,
    })
  ).token;

beforeAll(async () => {
  const { privateJwk, publicJwk } = await generateLocalKeyPair();
  signer = localSigner(privateJwk);
  verifier = createVerifier({
    issuer: ISS,
    audience: AUD,
    keys: localKeySource([publicJwk]),
  });
  token = await tokenWith(["records:write"]);
});

function req(body: BodyInit | null, headers: Record<string, string> = {}) {
  return new Request(URL_, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      ...headers,
    },
    body,
    ...(body instanceof ReadableStream ? { duplex: "half" } : {}),
  } as RequestInit);
}

function rejected<T>(r: GuardResult<T>) {
  if (r.ok) throw new Error("expected rejection");
  return r.response;
}

describe("records guard: happy path", () => {
  it("accepts a valid record and returns the verified tenant", async () => {
    const r = await createRecordsGuard(verifier).check(
      req(JSON.stringify(record())),
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.auth.tenantId).toBe(TENANT);
      expect(r.body.duration_s).toBe(170);
    }
  });

  it("accepts a record without the optional rating and with charset=utf-8", async () => {
    const { rating: _omit, ...noRating } = record();
    const r = await createRecordsGuard(verifier).check(
      req(JSON.stringify(noRating), {
        "content-type": "application/json; charset=UTF-8",
      }),
    );
    expect(r.ok).toBe(true);
  });
});

describe("records guard: token (checked first)", () => {
  it("401 without a token, challenge has no error code (RFC 6750 3.1)", async () => {
    const res = rejected(
      await createRecordsGuard(verifier).check(
        req("{}", { authorization: "" }),
      ),
    );
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ status: 401, code: "invalid_token" });
    expect(res.headers["WWW-Authenticate"]).toBe('Bearer realm="nova"');
    expect(res.headers["Content-Type"]).toBe("application/problem+json");
  });

  it("401 with error=invalid_token for a bad token, before the body is looked at", async () => {
    const res = rejected(
      await createRecordsGuard(verifier).check(
        req("not json", {
          authorization: "Bearer a.b.c",
          "content-type": "text/plain",
        }),
      ),
    );
    expect(res.status).toBe(401);
    expect(res.headers["WWW-Authenticate"]).toBe(
      'Bearer realm="nova", error="invalid_token"',
    );
    expect(res.body.detail).toBeUndefined(); // the reason is logged, not returned
  });

  it.each(["Basic dXNlcjpwYXNz", "Bearer", "Bearer not-a-jwt", "Token a.b.c"])(
    "401 with error=invalid_token for a malformed Authorization header %j",
    async (header) => {
      const res = rejected(
        await createRecordsGuard(verifier).check(
          req(JSON.stringify(record()), { authorization: header }),
        ),
      );
      expect(res.status).toBe(401);
      expect(res.headers["WWW-Authenticate"]).toContain(
        'error="invalid_token"',
      );
    },
  );

  it("403 insufficient_scope for a token without records:write", async () => {
    const other = await tokenWith(["devices:enroll"]);
    const res = rejected(
      await createRecordsGuard(verifier).check(
        req(JSON.stringify(record()), { authorization: `Bearer ${other}` }),
      ),
    );
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("insufficient_scope");
    expect(res.headers["WWW-Authenticate"]).toContain(
      'error="insufficient_scope"',
    );
  });

  it("503 with Retry-After when the revocation list is unavailable (not 401)", async () => {
    const down: Verifier = {
      verify: async () => Promise.reject(new RevocationUnavailableError()),
    };
    const res = rejected(
      await createRecordsGuard(down).check(req(JSON.stringify(record()))),
    );
    expect(res.status).toBe(503);
    expect(res.body.code).toBe("unavailable");
    expect(res.headers["Retry-After"]).toBe("30");
  });

  it("503 when the verifier fails for another reason (Key Vault down)", async () => {
    const down: Verifier = {
      verify: async () => Promise.reject(new Error("ECONNRESET")),
    };
    expect(
      rejected(
        await createRecordsGuard(down).check(req(JSON.stringify(record()))),
      ).status,
    ).toBe(503);
  });
});

describe("records guard: content type", () => {
  it.each([
    undefined,
    "text/plain",
    "application/json; charset=latin1",
    "application/jsonx",
    "multipart/form-data",
  ])("415 for %s", async (ct) => {
    const headers: Record<string, string> = {};
    if (ct) headers["content-type"] = ct;
    const r = new Request(URL_, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, ...headers },
      body: "{}",
    });
    if (!ct) r.headers.delete("content-type");
    const res = rejected(await createRecordsGuard(verifier).check(r));
    expect(res.status).toBe(415);
    expect(res.body.code).toBe("unsupported_media_type");
  });

  it("isJsonContentType", () => {
    expect(isJsonContentType("Application/JSON")).toBe(true);
    expect(isJsonContentType('application/json; charset="utf-8"')).toBe(true);
    expect(isJsonContentType(null)).toBe(false);
  });
});

describe("records guard: size", () => {
  it("413 when Content-Length is over 4096", async () => {
    const big = JSON.stringify(record({ pad: "x".repeat(5000) }));
    const res = rejected(await createRecordsGuard(verifier).check(req(big)));
    expect(res.status).toBe(413);
    expect(res.body.code).toBe("body_too_large");
  });

  it("413 for a chunked body without Content-Length that grows past the limit, and stops reading", async () => {
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        if (pulled > 100) controller.close();
        else controller.enqueue(new Uint8Array(1024));
      },
    });
    const res = rejected(await createRecordsGuard(verifier).check(req(stream)));
    expect(res.status).toBe(413);
    expect(pulled).toBeLessThan(10);
  });

  it("413 for a lying, non-numeric Content-Length", async () => {
    const r = {
      headers: new Headers({
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "content-length": "1e9",
      }),
      body: null,
    };
    expect(rejected(await createRecordsGuard(verifier).check(r)).status).toBe(
      413,
    );
  });

  it("a body of exactly 4096 bytes is read (then fails schema, not size)", async () => {
    const base = JSON.stringify(record({ app_version: "" }));
    const padded = base.slice(0, -1) + " ".repeat(4096 - base.length) + "}";
    expect(Buffer.byteLength(padded)).toBe(4096);
    const res = rejected(await createRecordsGuard(verifier).check(req(padded)));
    expect(res.status).toBe(400);
  });
});

describe("records guard: body", () => {
  const check = async (body: string) =>
    rejected(await createRecordsGuard(verifier).check(req(body)));

  it.each(["", "not json", "{", "[1,2", '"unterminated'])(
    "400 invalid_body for unparsable %j",
    async (body) => {
      const res = await check(body);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("invalid_body");
    },
  );

  it("400 for invalid UTF-8", async () => {
    const bytes = new Uint8Array([0x7b, 0x22, 0xff, 0xfe, 0x22, 0x7d]);
    const res = rejected(await createRecordsGuard(verifier).check(req(bytes)));
    expect(res.status).toBe(400);
  });

  it.each([
    ["array", "[]"],
    ["null", "null"],
    ["number", "42"],
    ["string", '"x"'],
  ])("400 for a JSON %s", async (_n, body) => {
    expect((await check(body)).status).toBe(400);
  });

  it("points at each bad field and never echoes the submitted value", async () => {
    const secret = "Emma-de-Vries-2019";
    const res = await check(
      JSON.stringify(
        record({
          duration_s: 99999,
          mode: secret,
          child_name: secret,
          session_hour: "2026-11-24T13:17:00Z",
        }),
      ),
    );
    expect(res.status).toBe(400);
    const pointers = res.body.errors!.map((e) => e.pointer).sort();
    expect(pointers).toEqual([
      "/child_name",
      "/duration_s",
      "/mode",
      "/session_hour",
    ]);
    expect(JSON.stringify(res)).not.toContain(secret);
    expect(JSON.stringify(res)).not.toContain("99999");
  });

  it("reports missing required fields with their pointer", async () => {
    const res = await check("{}");
    expect(res.body.errors).toContainEqual({
      pointer: "/event_id",
      message: "is required",
    });
  });

  it("rejects __proto__ as an extra property (no prototype pollution path)", async () => {
    const res = await check(
      JSON.stringify(record()).replace("{", '{"__proto__":{"admin":true},'),
    );
    expect(res.status).toBe(400);
    expect(res.body.errors).toContainEqual({
      pointer: "/__proto__",
      message: "is not allowed",
    });
    expect(({} as Record<string, unknown>).admin).toBeUndefined();
  });

  it(`caps errors at ${MAX_ERRORS}`, async () => {
    const extra = Object.fromEntries(
      Array.from({ length: 50 }, (_, i) => [`x${i}`, 1]),
    );
    const res = await check(JSON.stringify(record(extra)));
    expect(res.body.errors!.length).toBe(MAX_ERRORS);
  });

  it("escapes JSON Pointer characters in property names", async () => {
    const res = await check(JSON.stringify(record({ "a/b~c": 1 })));
    expect(res.body.errors).toContainEqual({
      pointer: "/a~1b~0c",
      message: "is not allowed",
    });
  });
});

describe("onReject", () => {
  it("reports status, code and reason, without token or body", async () => {
    const events: RejectEvent[] = [];
    const guard = createRecordsGuard(verifier, {
      onReject: (e) => events.push(e),
    });
    await guard.check(
      req(JSON.stringify(record()), { authorization: "Bearer a.b.c" }),
    );
    expect(events).toEqual([
      { status: 401, code: "invalid_token", reason: "malformed" },
    ]);
  });
});

// Type-level check: the guard's body type is the contract type.
const _typed = async (g: ReturnType<typeof createRecordsGuard>) => {
  const r = await g.check(req("{}"));
  if (r.ok) {
    const s: SessionRecord = r.body;
    return s;
  }
  return undefined;
};
