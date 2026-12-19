// Local development and tests: an ES256 key pair as JWKs instead of Key Vault.
import {
  createPrivateKey,
  sign as nodeSign,
  type KeyObject,
} from "node:crypto";
import {
  calculateJwkThumbprint,
  exportJWK,
  generateKeyPair,
  importJWK,
  type JWK,
} from "jose";
import type { Signer } from "./signer.js";
import type { KeySource } from "./verify.js";

export async function generateLocalKeyPair(): Promise<{
  privateJwk: JWK;
  publicJwk: JWK;
}> {
  const { privateKey, publicKey } = await generateKeyPair("ES256", {
    extractable: true,
  });
  const privateJwk = await exportJWK(privateKey);
  const publicJwk = await exportJWK(publicKey);
  const kid = await calculateJwkThumbprint(publicJwk);
  return {
    privateJwk: { ...privateJwk, kid, alg: "ES256" },
    publicJwk: { ...publicJwk, kid, alg: "ES256" },
  };
}

function assertEcP256(jwk: JWK): void {
  if (jwk.kty !== "EC" || jwk.crv !== "P-256")
    throw new Error("Expected an EC P-256 JWK");
}

/** Signs with a private JWK held in memory. Development and tests only. */
export function localSigner(privateJwk: JWK): Signer {
  assertEcP256(privateJwk);
  if (!privateJwk.d) throw new Error("Private JWK has no 'd'");
  const kid = privateJwk.kid ?? "local";
  const key: KeyObject = createPrivateKey({
    key: privateJwk as never,
    format: "jwk",
  });
  return {
    keyId: async () => kid,
    sign: async (_kid, signingInput) =>
      // ieee-p1363 = R || S, the JWS format (Node's default would be DER)
      new Uint8Array(
        nodeSign("sha256", signingInput, { key, dsaEncoding: "ieee-p1363" }),
      ),
  };
}

/** Public keys for verification from JWKs (for example TOKEN_LOCAL_PUBLIC_JWK). */
export function localKeySource(publicJwks: readonly JWK[]): KeySource {
  const keys = new Map<string, Promise<CryptoKey | Uint8Array>>();
  for (const jwk of publicJwks) {
    assertEcP256(jwk);
    if (jwk.d) throw new Error("Refusing a private JWK as a verification key");
    keys.set(
      jwk.kid ?? "local",
      importJWK(
        { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y } as JWK,
        "ES256",
      ) as Promise<CryptoKey | Uint8Array>,
    );
  }
  return { getKey: async (kid) => (await keys.get(kid)) ?? null };
}
