// Guard for POST /api/v1/records.
import { SCOPE_RECORDS_WRITE, type Verifier } from "@nova/auth";
import { sessionRecordSchema, type SessionRecord } from "@nova/contracts";
import {
  createJsonGuard,
  type JsonGuard,
  type JsonGuardOptions,
} from "./guard.js";

export function createRecordsGuard(
  verifier: Verifier,
  opts: Omit<JsonGuardOptions, "verifier" | "scope" | "schema"> = {},
): JsonGuard<SessionRecord> {
  return createJsonGuard<SessionRecord>({
    ...opts,
    verifier,
    scope: SCOPE_RECORDS_WRITE,
    schema: sessionRecordSchema,
  });
}
