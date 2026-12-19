// Azure Functions (Node.js v4 programming model) adapter. Import from "@nova/http-guard/functions".
import type {
  HttpRequest,
  HttpResponseInit,
  InvocationContext,
} from "@azure/functions";
import type { AuthContext } from "@nova/auth";
import type { GuardResponse } from "./problem.js";
import type { JsonGuard } from "./guard.js";

export const toHttpResponse = (r: GuardResponse): HttpResponseInit => ({
  status: r.status,
  headers: r.headers,
  jsonBody: r.body,
});

/** Handler that runs after the guard passed: `body` is schema-valid, `auth.tenantId` is verified. */
export type GuardedHandler<T> = (
  input: { body: T; auth: AuthContext; request: HttpRequest },
  context: InvocationContext,
) => Promise<HttpResponseInit>;

/**
 * Wraps a handler. Rejections are answered here and logged without token or body content.
 * Usage: app.http("records", { methods: ["POST"], route: "v1/records", handler: withGuard(guard, ingest) })
 */
export function withGuard<T>(
  guard: JsonGuard<T>,
  handler: GuardedHandler<T>,
): (
  request: HttpRequest,
  context: InvocationContext,
) => Promise<HttpResponseInit> {
  return async (request, context) => {
    const result = await guard.check(request);
    if (!result.ok) {
      const { status, body } = result.response;
      context.warn("request rejected", {
        status,
        code: body.code,
        invocationId: context.invocationId,
      });
      return toHttpResponse(result.response);
    }
    return handler({ body: result.body, auth: result.auth, request }, context);
  };
}
