import { beforeAll, describe, expect, it } from "vitest";
import type { JWK } from "jose";
import {
  AuthError,
  bearerToken,
  cachedRevocationList,
  createVerifier,
  generateLocalKeyPair,
  issueToken,
  localKeySource,
  localSigner,
  RevocationUnavailableError,
  type AuthErrorReason,
  type Verifier,
} from "../src/index.js";
import {
  AUD,
  DEVICE_1,
  ISS,
  TENANT_A,
  TENANT_B,
  claims,
  es256,
  hs256WithPublicKey,
  unsecured,
} from "./helpers.js";

let priv: JWK;
let pub: JWK;
let otherPriv: JWK;
let verifier: Verifier;

beforeAll(async () => {
  ({ privateJwk: priv, publicJwk: pub } = await generateLocalKeyPair());
  const other = await generateLocalKeyPair();
  // Same kid as the real key, different key material: signature must not verify.
  otherPriv = { ...other.privateJwk, kid: priv.kid! };
  verifier = createVerifier({
    issuer: ISS,
    audience: AUD,
    keys: localKeySource([pub]),
  });
});

async function rejects(
  p: Promise<unknown>,
  reason: AuthErrorReason,
  status = 401,
) {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err, `expected rejection with ${reason}`).toBeInstanceOf(AuthError);
  expect((err as AuthError).reason).toBe(reason);
  expect((err as AuthError).status).toBe(status);
}

describe("valid tokens", () => {
  it("accepts a tenant token from issueToken and returns the tenant from tid", async () => {
    const { token } = await issueToken(localSigner(priv), {
      issuer: ISS,
      audience: AUD,
      subject: TENANT_A,
      tenantId: TENANT_A,
      scopes: ["records:write"],
      ttlSeconds: 3600,
    });
    const ctx = await verifier.verify(token, "records:write");
    expect(ctx).toMatchObject({
      tenantId: TENANT_A,
      subject: TENANT_A,
      kind: "tenant",
      keyId: priv.kid,
    });
  });

  it("accepts a device token only when device tokens are enabled (phase 6)", async () => {
    const token = es256(priv, claims({ sub: DEVICE_1, tid: TENANT_A }));
    await rejects(verifier.verify(token), "tenant_mismatch");
    const phase6 = createVerifier({
      issuer: ISS,
      audience: AUD,
      keys: localKeySource([pub]),
      acceptDeviceTokens: true,
    });
    expect(await phase6.verify(token)).toMatchObject({
      kind: "device",
      subject: DEVICE_1,
      tenantId: TENANT_A,
    });
  });
});

describe("rejected tokens", () => {
  const now = () => Math.floor(Date.now() / 1000);

  it("missing token", () =>
    rejects(verifier.verify(undefined), "missing_token"));
  it("garbage", () => rejects(verifier.verify("not-a-jwt"), "malformed"));

  it("expired (beyond the 60 s clock tolerance)", () =>
    rejects(
      verifier.verify(
        es256(priv, claims({ iat: now() - 7200, exp: now() - 120 })),
      ),
      "expired",
    ));

  it("not yet valid (nbf in the future)", () =>
    rejects(
      verifier.verify(es256(priv, claims({ nbf: now() + 600 }))),
      "not_yet_valid",
    ));

  it("wrong audience", () =>
    rejects(
      verifier.verify(es256(priv, claims({ aud: "other-api" }))),
      "bad_audience",
    ));
  it("wrong issuer", () =>
    rejects(
      verifier.verify(es256(priv, claims({ iss: "https://evil.example" }))),
      "bad_issuer",
    ));

  it('alg "none"', () =>
    rejects(verifier.verify(unsecured(claims(), priv.kid!)), "bad_algorithm"));

  it("HS256 signed with the public key (algorithm confusion)", () =>
    rejects(
      verifier.verify(hs256WithPublicKey(pub, claims())),
      "bad_algorithm",
    ));

  it("ES384 in the header", () =>
    rejects(
      verifier.verify(es256(priv, claims(), { alg: "ES384" })),
      "bad_algorithm",
    ));

  it("signed by another key with the same kid", () =>
    rejects(verifier.verify(es256(otherPriv, claims())), "bad_signature"));

  it("payload changed after signing (tenant swapped)", async () => {
    const [h, , s] = es256(priv, claims()).split(".");
    const forged = Buffer.from(
      JSON.stringify(claims({ sub: TENANT_B, tid: TENANT_B })),
    ).toString("base64url");
    await rejects(verifier.verify(`${h}.${forged}.${s}`), "bad_signature");
  });

  it("unknown kid", () =>
    rejects(
      verifier.verify(es256(priv, claims(), { kid: "nope" })),
      "unknown_key",
    ));
  it("no kid", () =>
    rejects(
      verifier.verify(es256(priv, claims(), { kid: undefined })),
      "unknown_key",
    ));

  it("tenant mismatch: sub is not the tenant in a tenant token", () =>
    rejects(
      verifier.verify(es256(priv, claims({ sub: TENANT_B, tid: TENANT_A }))),
      "tenant_mismatch",
    ));

  it("tid is not a UUID", () =>
    rejects(
      verifier.verify(es256(priv, claims({ sub: "x", tid: "x" }))),
      "bad_claims",
    ));

  it("missing jti", () =>
    rejects(
      verifier.verify(es256(priv, claims({ jti: undefined }))),
      "bad_claims",
    ));

  it("lifetime longer than allowed", () =>
    rejects(
      verifier.verify(es256(priv, claims({ exp: now() + 500 * 24 * 3600 }))),
      "bad_claims",
    ));

  it("unknown tenant", async () => {
    const v = createVerifier({
      issuer: ISS,
      audience: AUD,
      keys: localKeySource([pub]),
      tenantExists: (t) => t === TENANT_B,
    });
    await rejects(v.verify(es256(priv, claims())), "unknown_tenant");
  });

  it("missing scope gives 403 insufficient_scope", () =>
    rejects(
      verifier.verify(
        es256(priv, claims({ scope: "devices:enroll" })),
        "records:write",
      ),
      "insufficient_scope",
      403,
    ));
});

describe("revocation", () => {
  it("rejects a revoked device and a revoked token ID, accepts the others", async () => {
    const revokedJti = "revoked-token";
    const list = cachedRevocationList(async () => ({
      subjects: [DEVICE_1],
      tokenIds: [revokedJti],
    }));
    await list.refresh();
    const v = createVerifier({
      issuer: ISS,
      audience: AUD,
      keys: localKeySource([pub]),
      acceptDeviceTokens: true,
      revocations: list,
    });
    await rejects(v.verify(es256(priv, claims({ sub: DEVICE_1 }))), "revoked");
    await rejects(
      v.verify(es256(priv, claims({ jti: revokedJti }))),
      "revoked",
    );
    const other = "d0000000-0000-4000-8000-000000000002";
    await expect(
      v.verify(es256(priv, claims({ sub: other }))),
    ).resolves.toMatchObject({ subject: other });
  });

  it("fails closed before the first load", async () => {
    const list = cachedRevocationList(async () => ({
      subjects: [],
      tokenIds: [],
    }));
    expect(() => list.isRevoked("x", "y")).toThrow(RevocationUnavailableError);
    await list.refresh();
    expect(list.isRevoked("x", "y")).toBe(false);
  });

  it("keeps the last good list when a reload fails", async () => {
    let calls = 0;
    const list = cachedRevocationList(
      async () => {
        calls += 1;
        if (calls > 1) throw new Error("storage down");
        return { subjects: [DEVICE_1], tokenIds: [] };
      },
      { refreshMs: 0, onError: () => {} },
    );
    await list.refresh();
    await list.refresh(); // fails
    expect(list.isRevoked(DEVICE_1, "j")).toBe(true);
    expect(list.isRevoked("other", "j")).toBe(false);
  });

  it("fails closed with RevocationUnavailableError (not AuthError) once too stale", async () => {
    let t = 1_000_000;
    const realNow = Date.now;
    Date.now = () => t;
    try {
      const list = cachedRevocationList(
        async () => {
          if (t > 1_000_000) throw new Error("storage down");
          return { subjects: [], tokenIds: [] };
        },
        { refreshMs: 1000, maxStaleMs: 5000, onError: () => {} },
      );
      await list.refresh();
      t += 6000;
      const v = createVerifier({
        issuer: ISS,
        audience: AUD,
        keys: localKeySource([pub]),
        revocations: list,
        now: () => new Date(t),
      });
      const token = es256(
        priv,
        claims({ iat: Math.floor(t / 1000), exp: Math.floor(t / 1000) + 600 }),
      );
      await expect(v.verify(token)).rejects.toBeInstanceOf(
        RevocationUnavailableError,
      );
    } finally {
      Date.now = realNow;
    }
  });
});

describe("bearerToken", () => {
  it.each([
    ["Bearer a.b.c", "a.b.c"],
    ["bearer a.b.c", "a.b.c"],
    ["Bearer  a.b.c ", "a.b.c"],
    ["Basic a.b.c", undefined],
    ["Bearer", undefined],
    ["Bearer a.b", undefined],
    [null, undefined],
  ])("%s", (header, expected) => {
    expect(bearerToken(header)).toBe(expected);
  });
});
