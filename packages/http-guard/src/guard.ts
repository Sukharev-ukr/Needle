// Request guard for JSON endpoints. Order: token, content type, size, parse, schema.
// Checking the token first means an unauthenticated caller learns nothing about the body
// rules and the body is never read for them.
import {
  AuthError,
  bearerToken,
  RevocationUnavailableError,
  type AuthContext,
  type Verifier,
} from "@nova/auth";
import { problem, type GuardResponse } from "./problem.js";
import { compileSchema, type ValidationErrors } from "./validate.js";

/** The parts of a request the guard reads. Matches fetch `Request` and Azure Functions `HttpRequest`. */
export interface GuardRequest {
  headers: { get(name: string): string | null };
  /** Web ReadableStream (DOM or node:stream/web types). Chunks are checked when read. */
  body: { getReader(): BodyReader } | null;
}

/** The reader methods the guard uses, so both DOM and node:stream/web stream types fit. */
export interface BodyReader {
  read(): Promise<{ done: boolean; value?: unknown }>;
  cancel(reason?: unknown): Promise<void>;
  releaseLock(): void;
}

export type GuardResult<T> =
  | { ok: true; auth: AuthContext; body: T }
  | { ok: false; response: GuardResponse };

/** Why a request was rejected, for logs. Contains no token, header or body content. */
export interface RejectEvent {
  status: number;
  code: string;
  /** AuthError reason, or a short tag such as "content_length". */
  reason: string;
  errors?: ValidationErrors;
}

export interface JsonGuardOptions {
  verifier: Verifier;
  /** Scope the token must carry, e.g. records:write. */
  scope: string;
  /** JSON Schema 2020-12 from @nova/contracts. */
  schema: object;
  /** Largest accepted body in bytes. Default 4096 (contract: 4 KB). */
  maxBytes?: number;
  /** Seconds for Retry-After on 503. Default 30. */
  retryAfterSeconds?: number;
  onReject?: (event: RejectEvent) => void;
}

export interface JsonGuard<T> {
  check(request: GuardRequest): Promise<GuardResult<T>>;
}

const REALM = 'Bearer realm="nova"';

/** application/json, optionally with charset=utf-8. Anything else is 415. */
export function isJsonContentType(value: string | null): boolean {
  if (!value) return false;
  const [type, ...params] = value.split(";").map((p) => p.trim().toLowerCase());
  if (type !== "application/json") return false;
  return params.every(
    (p) => p === "" || p === "charset=utf-8" || p === 'charset="utf-8"',
  );
}

class TooLarge extends Error {}

/** Reads at most maxBytes; throws TooLarge as soon as the stream goes past it. */
async function readLimited(
  body: GuardRequest["body"],
  maxBytes: number,
): Promise<Uint8Array> {
  if (!body) return new Uint8Array(0);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!(value instanceof Uint8Array))
        throw new TypeError("request body chunk is not bytes");
      total += value.byteLength;
      if (total > maxBytes) throw new TooLarge();
      chunks.push(value);
    }
  } finally {
    if (total > maxBytes) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

export function createJsonGuard<T>(opts: JsonGuardOptions): JsonGuard<T> {
  const maxBytes = opts.maxBytes ?? 4096;
  const retryAfter = String(opts.retryAfterSeconds ?? 30);
  const validate = compileSchema<T>(opts.schema);
  const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });

  const reject = (response: GuardResponse, reason: string): GuardResult<T> => {
    opts.onReject?.({
      status: response.status,
      code: response.body.code,
      reason,
      ...(response.body.errors ? { errors: response.body.errors } : {}),
    });
    return { ok: false, response };
  };

  const unavailable = (reason: string) =>
    reject(
      problem(503, "unavailable", "Try again later.", {
        headers: { "Retry-After": retryAfter },
      }),
      reason,
    );

  return {
    async check(request) {
      // 1. Token
      let auth: AuthContext;
      try {
        const header = request.headers.get("authorization");
        const token = bearerToken(header);
        // A header that is present but not "Bearer <jwt>" is an invalid token, not a missing one.
        if (header && header.trim() !== "" && !token)
          throw new AuthError("malformed");
        auth = await opts.verifier.verify(token, opts.scope);
      } catch (err) {
        if (err instanceof AuthError) {
          if (err.status === 403) {
            return reject(
              problem(403, "insufficient_scope", undefined, {
                headers: {
                  "WWW-Authenticate": `${REALM}, error="insufficient_scope", scope="${opts.scope}"`,
                },
              }),
              err.reason,
            );
          }
          // RFC 6750 3.1: no error code when the request had no token at all.
          const challenge =
            err.reason === "missing_token"
              ? REALM
              : `${REALM}, error="invalid_token"`;
          return reject(
            problem(401, "invalid_token", undefined, {
              headers: { "WWW-Authenticate": challenge },
            }),
            err.reason,
          );
        }
        // Key Vault or revocation store down: the tablet keeps the record and retries.
        return unavailable(
          err instanceof RevocationUnavailableError
            ? "revocation_unavailable"
            : "verifier_error",
        );
      }

      // 2. Content type
      if (!isJsonContentType(request.headers.get("content-type"))) {
        return reject(
          problem(415, "unsupported_media_type", "Send application/json."),
          "content_type",
        );
      }

      // 3. Size: declared length first, then the bytes actually read.
      const declared = request.headers.get("content-length");
      if (
        declared !== null &&
        (!/^\d+$/.test(declared) || Number(declared) > maxBytes)
      ) {
        return reject(
          problem(
            413,
            "body_too_large",
            `The body must be at most ${maxBytes} bytes.`,
          ),
          "content_length",
        );
      }
      let bytes: Uint8Array;
      try {
        bytes = await readLimited(request.body, maxBytes);
      } catch (err) {
        if (err instanceof TooLarge) {
          return reject(
            problem(
              413,
              "body_too_large",
              `The body must be at most ${maxBytes} bytes.`,
            ),
            "body_length",
          );
        }
        throw err;
      }

      // 4. Parse
      let data: unknown;
      try {
        data = JSON.parse(utf8.decode(bytes));
      } catch {
        return reject(
          problem(400, "invalid_body", "The body is not valid UTF-8 JSON.", {
            errors: [{ pointer: "", message: "is not valid JSON" }],
          }),
          "parse",
        );
      }

      // 5. Schema
      const result = validate(data);
      if (!result.ok) {
        return reject(
          problem(400, "invalid_body", "The body does not match the schema.", {
            errors: result.errors,
          }),
          "schema",
        );
      }
      return { ok: true, auth, body: result.value };
    },
  };
}
