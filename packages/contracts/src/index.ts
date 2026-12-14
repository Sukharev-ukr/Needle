// Public surface of @nova/contracts. Types come from openapi-typescript,
// schemas from scripts/export-schemas.mjs; both are generated from api/openapi.yaml.
import type { components, paths } from "./openapi.generated.js";

export type { components, paths };

export type SessionRecord = components["schemas"]["SessionRecord"];
export type EnrollRequest = components["schemas"]["EnrollRequest"];
export type EnrollResponse = components["schemas"]["EnrollResponse"];
export type Health = components["schemas"]["Health"];
export type Problem = components["schemas"]["Problem"];
export type ProblemCode = Problem["code"];

export {
  contractVersion,
  enrollRequestSchema,
  sessionRecordSchema,
} from "./schemas.generated.js";
