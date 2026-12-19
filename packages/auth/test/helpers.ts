import { createHmac, createPrivateKey, randomUUID, sign } from "node:crypto";
import { base64url, type JWK } from "jose";

export const TENANT_A = "11111111-1111-4111-8111-111111111111";
export const TENANT_B = "22222222-2222-4222-8222-222222222222";
export const DEVICE_1 = "d0000000-0000-4000-8000-000000000001";
export const ISS = "https://nova.test";
export const AUD = "nova-ingest";

const b64 = (v: unknown) => base64url.encode(JSON.stringify(v));

export function claims(
  overrides: Record<string, unknown> = {},
  now = Math.floor(Date.now() / 1000),
) {
  return {
    iss: ISS,
    aud: AUD,
    sub: TENANT_A,
    tid: TENANT_A,
    scope: "records:write",
    iat: now,
    exp: now + 3600,
    jti: randomUUID(),
    ...overrides,
  };
}

/** Signs any header/payload with ES256 and a private JWK, bypassing issueToken's guards. */
export function es256(
  privateJwk: JWK,
  payload: object,
  header: object = {},
): string {
  const h = { alg: "ES256", typ: "JWT", kid: privateJwk.kid, ...header };
  const input = `${b64(h)}.${b64(payload)}`;
  const key = createPrivateKey({ key: privateJwk as never, format: "jwk" });
  const sig = sign("sha256", Buffer.from(input), {
    key,
    dsaEncoding: "ieee-p1363",
  });
  return `${input}.${base64url.encode(sig)}`;
}

/** alg "none": no signature at all. */
export function unsecured(payload: object, kid: string): string {
  return `${b64({ alg: "none", typ: "JWT", kid })}.${b64(payload)}.`;
}

/** HS256 signed with the *public* key as the HMAC secret (classic key-confusion attack). */
export function hs256WithPublicKey(publicJwk: JWK, payload: object): string {
  const input = `${b64({ alg: "HS256", typ: "JWT", kid: publicJwk.kid })}.${b64(payload)}`;
  const secret = JSON.stringify({
    kty: publicJwk.kty,
    crv: publicJwk.crv,
    x: publicJwk.x,
    y: publicJwk.y,
  });
  return `${input}.${base64url.encode(createHmac("sha256", secret).update(input).digest())}`;
}
