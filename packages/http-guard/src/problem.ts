// RFC 9457 problem responses with the codes from api/openapi.yaml (ADR-0009).
import type { Problem, ProblemCode } from "@nova/contracts";

export interface GuardResponse {
  status: number;
  headers: Record<string, string>;
  body: Problem;
}

const TITLES: Record<number, string> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  413: "Content Too Large",
  415: "Unsupported Media Type",
  503: "Service Unavailable",
};

export function problem(
  status: number,
  code: ProblemCode,
  detail?: string,
  extra?: { errors?: Problem["errors"]; headers?: Record<string, string> },
): GuardResponse {
  const body: Problem = {
    type: "about:blank",
    title: TITLES[status] ?? "Error",
    status,
    code,
  };
  if (detail) body.detail = detail;
  if (extra?.errors) body.errors = extra.errors;
  return {
    status,
    headers: {
      "Content-Type": "application/problem+json",
      "Cache-Control": "no-store",
      ...extra?.headers,
    },
    body,
  };
}
