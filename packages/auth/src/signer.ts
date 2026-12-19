// Issue tokens. A Signer produces a raw ES256 signature (R || S, 64 bytes, RFC 7518 3.4)
// over the JWS signing input; this module assembles the compact JWS around it, so the
// same code serves Key Vault (private key never leaves the vault) and local development.
import { randomUUID } from "node:crypto";
import { base64url } from "jose";
import type { NovaClaims } from "./claims.js";

export interface Signer {
  /** Returns the key ID (kid) to put in the header for the next signature. */
  keyId(): Promise<string>;
  /** ES256 (SHA-256 + ECDSA P-256) over the JWS signing input; returns R || S (64 bytes). */
  sign(kid: string, signingInput: Uint8Array): Promise<Uint8Array>;
}

export interface IssueOptions {
  issuer: string;
  audience: string;
  subject: string;
  tenantId: string;
  scopes: readonly string[];
  /** Lifetime in seconds. */
  ttlSeconds: number;
  /** For tests. */
  now?: Date;
}

const encoder = new TextEncoder();

export async function issueToken(
  signer: Signer,
  opts: IssueOptions,
): Promise<{ token: string; claims: NovaClaims; kid: string }> {
  if (!Number.isInteger(opts.ttlSeconds) || opts.ttlSeconds <= 0) {
    throw new Error("ttlSeconds must be a positive integer");
  }
  const iat = Math.floor((opts.now ?? new Date()).getTime() / 1000);
  const claims: NovaClaims = {
    iss: opts.issuer,
    aud: opts.audience,
    sub: opts.subject,
    tid: opts.tenantId,
    scope: opts.scopes.join(" "),
    iat,
    exp: iat + opts.ttlSeconds,
    jti: randomUUID(),
  };
  const kid = await signer.keyId();
  const header = { alg: "ES256", typ: "JWT", kid };
  const signingInput = `${base64url.encode(JSON.stringify(header))}.${base64url.encode(JSON.stringify(claims))}`;
  const signature = await signer.sign(kid, encoder.encode(signingInput));
  if (signature.length !== 64) {
    // A DER-encoded signature (70-72 bytes) would mean the signer is not JWS-compatible.
    throw new Error(
      `ES256 signature must be 64 bytes (R || S), got ${signature.length}`,
    );
  }
  return {
    token: `${signingInput}.${base64url.encode(signature)}`,
    claims,
    kid,
  };
}
