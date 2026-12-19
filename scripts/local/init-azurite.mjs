// Creates the queues in Azurite (Azurite does not create them on first use).
// With --check it only verifies that they exist (used by scripts/local/smoke.sh).
// No dependencies: signs requests with the well-known Azurite dev key (SharedKey).
// The key below is Azurite's public development key, not a secret:
// https://learn.microsoft.com/azure/storage/common/storage-use-azurite#well-known-storage-account-and-key
import { createHmac } from "node:crypto";

const account = "devstoreaccount1";
const key = Buffer.from(
  "Eby8vdM02xNOcqFlqUwJPLlmEtlCDXJ1OUzFT50uSRZ6IFsuFq2UVErCz4I6tq/K1SZFPTOtr/KBHBeksoGMGw==",
  "base64",
);
const endpoint = process.env.AZURITE_QUEUE_ENDPOINT ?? "http://127.0.0.1:10001";
const queues = (process.env.QUEUES ?? "records,records-poison")
  .split(",")
  .map((q) => q.trim());
const version = "2021-12-02";

// SharedKey for the Queue service, path-style (emulator) URLs.
async function signedFetch(method, path, query = {}) {
  const date = new Date().toUTCString();
  const params = Object.entries(query).sort(([a], [b]) => a.localeCompare(b));
  const canonicalResource =
    `/${account}${path}` +
    params.map(([k, v]) => `\n${k.toLowerCase()}:${v}`).join("");
  const stringToSign = [
    method,
    "", // Content-Encoding
    "", // Content-Language
    "", // Content-Length (empty when 0)
    "", // Content-MD5
    "", // Content-Type
    "", // Date (x-ms-date is used instead)
    "", // If-Modified-Since
    "", // If-Match
    "", // If-None-Match
    "", // If-Unmodified-Since
    "", // Range
    `x-ms-date:${date}\nx-ms-version:${version}`,
    canonicalResource,
  ].join("\n");
  const signature = createHmac("sha256", key)
    .update(stringToSign, "utf8")
    .digest("base64");
  const qs = new URLSearchParams(params).toString();
  return fetch(`${endpoint}${path}${qs ? `?${qs}` : ""}`, {
    method,
    headers: {
      "x-ms-date": date,
      "x-ms-version": version,
      Authorization: `SharedKey ${account}:${signature}`,
      "Content-Length": "0",
    },
  });
}

if (process.argv.includes("--check")) {
  const res = await signedFetch("GET", `/${account}/`, { comp: "list" });
  if (res.status !== 200)
    throw new Error(`list queues: HTTP ${res.status} ${await res.text()}`);
  const body = await res.text();
  const missing = queues.filter((q) => !body.includes(`<Name>${q}</Name>`));
  if (missing.length > 0) {
    console.error(`missing queues: ${missing.join(", ")}`);
    process.exit(1);
  }
  console.log(`queues present: ${queues.join(", ")}`);
} else {
  for (const name of queues) {
    const res = await signedFetch("PUT", `/${account}/${name}`);
    // 201 = created, 204 = already exists with the same metadata
    if (res.status !== 201 && res.status !== 204) {
      throw new Error(`create ${name}: HTTP ${res.status} ${await res.text()}`);
    }
    console.log(`queue ${name}: ${res.status === 201 ? "created" : "exists"}`);
  }
}
