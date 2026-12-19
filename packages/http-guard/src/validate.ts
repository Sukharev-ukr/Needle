// JSON Schema 2020-12 validation with the schemas generated from the contract (ADR-0011).
// Error messages name the field and the rule, never the submitted value.
import {
  Ajv2020,
  type ErrorObject,
  type ValidateFunction,
} from "ajv/dist/2020.js";
import addFormatsImport from "ajv-formats";
import type { Problem } from "@nova/contracts";

// ajv-formats is CommonJS; under NodeNext its default import is the module object.
const addFormats = addFormatsImport as unknown as (ajv: Ajv2020) => Ajv2020;

export const MAX_ERRORS = 20;

export type ValidationErrors = NonNullable<Problem["errors"]>;

export type Validated<T> =
  { ok: true; value: T } | { ok: false; errors: ValidationErrors };

export function compileSchema<T>(
  schema: object,
): (data: unknown) => Validated<T> {
  const ajv = new Ajv2020({ strict: true, allErrors: true, messages: true });
  addFormats(ajv);
  const validate = ajv.compile(schema) as ValidateFunction<T>;
  return (data) =>
    validate(data)
      ? { ok: true, value: data as T }
      : { ok: false, errors: toErrors(validate.errors ?? []) };
}

const escapePointer = (key: string) =>
  key.replace(/~/g, "~0").replace(/\//g, "~1");

function toErrors(errors: ErrorObject[]): ValidationErrors {
  const seen = new Set<string>();
  const out: ValidationErrors = [];
  for (const e of errors) {
    let pointer = e.instancePath;
    let message = e.message ?? "is invalid";
    if (e.keyword === "required") {
      pointer += `/${escapePointer(String(e.params.missingProperty))}`;
      message = "is required";
    } else if (e.keyword === "additionalProperties") {
      pointer += `/${escapePointer(String(e.params.additionalProperty))}`;
      message = "is not allowed";
    } else if (e.keyword === "enum") {
      message = `must be one of: ${(e.params.allowedValues as unknown[]).join(", ")}`;
    }
    const key = `${pointer}\u0000${message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ pointer, message });
    if (out.length >= MAX_ERRORS) break;
  }
  return out;
}
