# ADR-0012: Token format (ES256, claims, enrolment route)

- Status: accepted (2026-12-19, implemented in `packages/auth`; replaces the token-format part of ADR-0002)
- Date: 2026-12-14
- Deciders: Ihor Sukharev

## Context

ADR-0002 chose HS256 with claims `tid`, `did`, `iat` and the route `/api/v1/enrol`. With a symmetric key, every service that verifies a token can also mint one. The contract (0.2.0) needs one agreed token format for phase 1 tenant tokens and phase 6 device tokens. The revocation design of ADR-0002 (deny list, 60 s cache) stays.

## Options

1. Keep HS256 (ADR-0002).
2. ES256, signed with the Key Vault `sign` operation; the private key never leaves Key Vault.
3. ES256, private key stored as a Key Vault secret and signed with `jose` in the Function.

## Decision

Option 2.

- Header: `alg: ES256`, `kid` = Key Vault key version. Verifiers accept only ES256 (no `none`, no HS256).
- Claims: `iss`, `aud`, `sub`, `tid`, `scope`, `exp`, `jti`. Phase 1: `sub` = `tid` = tenant. Phase 6: `sub` = device ID (replaces `did`), `tid` = tenant. Revocation keys on `sub` for device tokens.
- Scope for ingest: `records:write`.
- Enrolment route: `POST /api/v1/devices/enroll`.
- The tenant used for database routing comes only from the verified `tid`.
- Signing uses `CryptographyClient.signData("ES256", data)`: the SDK hashes the signing input with SHA-256 locally and Key Vault signs the digest. Local keys use Node `crypto.sign("sha256", data, { dsaEncoding: "ieee-p1363" })`.
- The verifier accepts a `kid` only if it looks like a Key Vault version (32 hex characters) and caches public keys per version, with a 60 s negative cache so unknown `kid`s cannot be used to flood Key Vault.
- If the revocation list cannot be loaded (or is older than 15 minutes) the API answers 503, not 401. A 401 makes the tablet drop its token and ask for enrolment, which an outage must not cause.

## Consequences

- Verification needs only the public JWK (cached), so a leaked verifier config cannot mint tokens.
- One Key Vault call per issued token. Tokens are issued only at enrolment, so the cost and latency are negligible.
- We assemble the JWS ourselves (Key Vault returns the raw R||S signature), so this code needs its own tests.
- Option 3 is simpler but puts the private key in Function memory, and any identity that can read the secret can mint tokens.

- Pitfall found while building: Node's `crypto.sign(null, digest, ecKey)` hashes again, so a "pre-hashed" digest gives a signature no JWT library accepts. Signing the signing input with `"sha256"` (or `signData` in Key Vault) avoids it; a test checks every issued token with `jose`.

## Evidence

- `packages/auth/test/verify.test.ts`: valid tenant and device tokens; rejects missing, garbage, expired, not-yet-valid, wrong `aud`, wrong `iss`, `alg: none`, HS256 signed with the public key (algorithm confusion), ES384, another key with the same `kid`, tampered payload, unknown or missing `kid`, tenant mismatch, non-UUID `tid`, missing `jti`, too long lifetime, unknown tenant (all 401) and missing scope (403); revoked device and token; revocation list unavailable.
- `packages/auth/test/keyvault.test.ts`: sign and verify through a fake Key Vault, key rotation, disabled version, negative cache, DER signature refused.
- Not yet run against a real Key Vault: that the service returns R‖S (64 bytes) is from RFC 7518 and the SDK, not from a live call. `issueToken` refuses any signature that is not 64 bytes, so a wrong format fails loudly at enrolment, not silently at verification. Check it in phase 4 with a one-off sign call on staging.
