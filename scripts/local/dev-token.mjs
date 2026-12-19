#!/usr/bin/env node
// Local development only: makes an ES256 key pair (kept in .local/, git-ignored) and prints
// a tenant token plus the TOKEN_LOCAL_* values for api/local.settings.json.
// Usage: npm run local:token -- [--tenant <uuid>] [--scope "records:write"] [--ttl <seconds>] [--json]
// Azure never uses these keys: with TOKEN_KEY_ID set, @nova/auth signs and verifies with Key Vault.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  generateLocalKeyPair,
  isUuid,
  issueToken,
  localSigner,
} from "@nova/auth";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const keyFile = join(root, ".local", "dev-token-keys.json");

const { values } = parseArgs({
  options: {
    tenant: { type: "string", default: "11111111-1111-4111-8111-111111111111" },
    scope: { type: "string", default: "records:write" },
    ttl: { type: "string", default: "86400" },
    issuer: { type: "string", default: "https://nova.local" },
    audience: { type: "string", default: "nova-ingest" },
    json: { type: "boolean", default: false },
  },
});

if (!isUuid(values.tenant)) throw new Error("--tenant must be a UUID");
const ttlSeconds = Number(values.ttl);
if (
  !Number.isInteger(ttlSeconds) ||
  ttlSeconds <= 0 ||
  ttlSeconds > 7 * 86400
) {
  throw new Error("--ttl must be 1..604800 seconds");
}

let keys;
if (existsSync(keyFile)) {
  keys = JSON.parse(readFileSync(keyFile, "utf8"));
} else {
  keys = await generateLocalKeyPair();
  mkdirSync(dirname(keyFile), { recursive: true });
  writeFileSync(keyFile, JSON.stringify(keys, null, 2) + "\n", { mode: 0o600 });
}

const { token, claims } = await issueToken(localSigner(keys.privateJwk), {
  issuer: values.issuer,
  audience: values.audience,
  subject: values.tenant,
  tenantId: values.tenant,
  scopes: values.scope.split(/\s+/).filter(Boolean),
  ttlSeconds,
});

const settings = {
  TOKEN_LOCAL_PUBLIC_JWK: JSON.stringify(keys.publicJwk),
  TOKEN_LOCAL_PRIVATE_JWK: JSON.stringify(keys.privateJwk),
};

if (values.json) {
  console.log(JSON.stringify({ token, claims, settings }, null, 2));
} else {
  console.log(`# Keys: ${keyFile} (git-ignored; delete it to rotate)`);
  console.log("# Add to api/local.settings.json under Values:");
  for (const [k, v] of Object.entries(settings))
    console.log(`${JSON.stringify(k)}: ${JSON.stringify(v)},`);
  console.log(
    `\n# Token for tenant ${claims.tid}, scope "${claims.scope}", expires ${new Date(claims.exp * 1000).toISOString()}:`,
  );
  console.log(token);
}
