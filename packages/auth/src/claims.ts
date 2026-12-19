// Token claims and errors (ADR-0012).

/** Scope required by POST /api/v1/records. */
export const SCOPE_RECORDS_WRITE = "records:write";

/** Claims NOVA puts in every token. */
export interface NovaClaims {
  iss: string;
  aud: string;
  /** Tenant ID (tenant token, phase 1) or device ID (device token, phase 6). */
  sub: string;
  /** Tenant ID. The only source of the tenant used for database routing. */
  tid: string;
  /** Space-separated scopes. */
  scope: string;
  iat: number;
  exp: number;
  jti: string;
}

/** What a verified token tells the caller. */
export interface AuthContext {
  tenantId: string;
  subject: string;
  kind: "tenant" | "device";
  scopes: readonly string[];
  tokenId: string;
  keyId: string;
  expiresAt: Date;
}

/** Stable reasons; map to problem codes invalid_token (401) and insufficient_scope (403). */
export type AuthErrorReason =
  | "missing_token"
  | "malformed"
  | "bad_algorithm"
  | "bad_signature"
  | "unknown_key"
  | "expired"
  | "not_yet_valid"
  | "bad_issuer"
  | "bad_audience"
  | "bad_claims"
  | "tenant_mismatch"
  | "unknown_tenant"
  | "revoked"
  | "insufficient_scope";

export class AuthError extends Error {
  readonly reason: AuthErrorReason;
  /** HTTP status to answer with. */
  readonly status: 401 | 403;
  /** Problem code from the OpenAPI contract. */
  readonly code: "invalid_token" | "insufficient_scope";

  constructor(reason: AuthErrorReason, message?: string) {
    super(message ?? reason);
    this.name = "AuthError";
    this.reason = reason;
    this.status = reason === "insufficient_scope" ? 403 : 401;
    this.code =
      reason === "insufficient_scope" ? "insufficient_scope" : "invalid_token";
  }
}

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const isUuid = (value: unknown): value is string =>
  typeof value === "string" && UUID.test(value);
