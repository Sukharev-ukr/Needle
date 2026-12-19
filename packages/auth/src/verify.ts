// Verify NOVA tokens (ADR-0012). Only ES256 is accepted, whatever the token header says.
// The tenant for database routing comes only from the verified `tid` claim.
import {
  decodeProtectedHeader,
  errors,
  jwtVerify,
  type JWTPayload,
} from "jose";
import {
  AuthError,
  isUuid,
  type AuthContext,
  type AuthErrorReason,
} from "./claims.js";
import { noRevocations, type RevocationList } from "./revocation.js";

export interface KeySource {
  /** Public key for this kid, or null if unknown. */
  getKey(kid: string): Promise<CryptoKey | Uint8Array | null>;
}

export interface VerifierOptions {
  issuer: string;
  audience: string;
  keys: KeySource;
  revocations?: RevocationList;
  /** Phase 6: accept tokens whose `sub` is a device ID. Phase 1: only tenant tokens (sub = tid). */
  acceptDeviceTokens?: boolean;
  /** Optional check that the tenant exists (e.g. cached list from the tenants table). */
  tenantExists?: (tenantId: string) => Promise<boolean> | boolean;
  /** Seconds of clock skew allowed for exp/nbf/iat. Default 60. */
  clockToleranceSeconds?: number;
  /** Longest lifetime (exp - iat) accepted. Default 400 days. */
  maxLifetimeSeconds?: number;
  /** For tests. */
  now?: () => Date;
}

export interface Verifier {
  /** Verifies the token and checks that it carries `requiredScope`. Throws AuthError. */
  verify(
    token: string | undefined,
    requiredScope?: string,
  ): Promise<AuthContext>;
}

const fail = (reason: AuthErrorReason, message?: string): never => {
  throw new AuthError(reason, message);
};

function mapJoseError(err: unknown): never {
  if (err instanceof AuthError) throw err;
  if (err instanceof errors.JWTExpired) fail("expired");
  if (err instanceof errors.JWTClaimValidationFailed) {
    if (err.claim === "iss") fail("bad_issuer");
    if (err.claim === "aud") fail("bad_audience");
    if (err.claim === "nbf" || err.claim === "iat") fail("not_yet_valid");
    fail("bad_claims", `claim ${err.claim}: ${err.reason}`);
  }
  if (err instanceof errors.JOSEAlgNotAllowed) fail("bad_algorithm");
  if (err instanceof errors.JWSSignatureVerificationFailed)
    fail("bad_signature");
  if (err instanceof errors.JWSInvalid || err instanceof errors.JWTInvalid)
    fail("malformed");
  // Anything else (unsupported key type, crypto error): reject, never accept.
  fail("bad_signature", err instanceof Error ? err.message : String(err));
  throw err; // unreachable, keeps TypeScript happy
}

export function createVerifier(opts: VerifierOptions): Verifier {
  const revocations = opts.revocations ?? noRevocations;
  const tolerance = opts.clockToleranceSeconds ?? 60;
  const maxLifetime = opts.maxLifetimeSeconds ?? 400 * 24 * 3600;

  return {
    async verify(token, requiredScope) {
      if (!token) fail("missing_token");
      const jwt = token as string;

      // Reject anything that is not ES256 before touching keys (alg "none", HS256 key confusion).
      let header;
      try {
        header = decodeProtectedHeader(jwt);
      } catch {
        fail("malformed");
      }
      if (header?.alg !== "ES256") fail("bad_algorithm");
      if (typeof header?.kid !== "string" || header.kid.length === 0)
        fail("unknown_key");
      const kid = header!.kid as string;

      const key = await opts.keys.getKey(kid);
      if (!key) fail("unknown_key");

      let payload: JWTPayload;
      try {
        ({ payload } = await jwtVerify(jwt, key!, {
          algorithms: ["ES256"],
          issuer: opts.issuer,
          audience: opts.audience,
          requiredClaims: ["iss", "aud", "sub", "exp", "iat", "jti"],
          clockTolerance: tolerance,
          ...(opts.now ? { currentDate: opts.now() } : {}),
        }));
      } catch (err) {
        mapJoseError(err);
      }

      const { sub, tid, scope, jti, iat, exp } = payload! as JWTPayload & {
        tid?: unknown;
        scope?: unknown;
      };
      if (!isUuid(tid)) fail("bad_claims", "tid must be a UUID");
      if (
        typeof sub !== "string" ||
        typeof jti !== "string" ||
        typeof scope !== "string"
      ) {
        fail("bad_claims", "sub, jti and scope must be strings");
      }
      if (
        typeof iat !== "number" ||
        typeof exp !== "number" ||
        exp - iat > maxLifetime
      ) {
        fail("bad_claims", "token lifetime too long");
      }

      let kind: AuthContext["kind"];
      if (sub === tid) kind = "tenant";
      else if (opts.acceptDeviceTokens && isUuid(sub)) kind = "device";
      else fail("tenant_mismatch", "sub does not match tid");

      if (opts.tenantExists && !(await opts.tenantExists(tid as string)))
        fail("unknown_tenant");
      if (revocations.isRevoked(sub as string, jti as string)) fail("revoked");

      const scopes = (scope as string).split(" ").filter(Boolean);
      if (requiredScope && !scopes.includes(requiredScope))
        fail("insufficient_scope");

      return {
        tenantId: tid as string,
        subject: sub as string,
        kind: kind!,
        scopes,
        tokenId: jti as string,
        keyId: kid,
        expiresAt: new Date((exp as number) * 1000),
      };
    },
  };
}

/** Extracts the token from an Authorization header ("Bearer <token>", case-insensitive scheme). */
export function bearerToken(
  authorization: string | null | undefined,
): string | undefined {
  if (!authorization) return undefined;
  const match =
    /^Bearer[ ]+([A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]*\.[A-Za-z0-9\-_]*)[ ]*$/i.exec(
      authorization,
    );
  return match?.[1];
}
