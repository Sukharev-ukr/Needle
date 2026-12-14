# ADR-0012: Token format (ES256, claims, enrolment route)

- Status: proposed (implemented in phase 3; replaces the token-format part of ADR-0002)
- Date: 2026-12-14
- Deciders: Ihor Sukharev

## Context

ADR-0002 chose HS256 with claims `tid`, `did`, `iat` and the route `/api/v1/enrol`. With a symmetric key, every service that verifies a token can also mint one. The contract (0.2.0) needs one agreed token format for phase 1 tenant tokens and phase 6 device tokens. The revocation design of ADR-0002 (deny list, 60 s cache) stays.

## Options

1. Keep HS256 (ADR-0002).
2. ES256, signed with the Key Vault `sign` operation; the private key never leaves Key Vault.
3. ES256, private key stored as a Key Vault secret and signed with `jose` in the Function.

## Decision

Option 2 (to be confirmed with a working spike in phase 3).

- Header: `alg: ES256`, `kid` = Key Vault key version. Verifiers accept only ES256 (no `none`, no HS256).
- Claims: `iss`, `aud`, `sub`, `tid`, `scope`, `exp`, `jti`. Phase 1: `sub` = `tid` = tenant. Phase 6: `sub` = device ID (replaces `did`), `tid` = tenant. Revocation keys on `sub` for device tokens.
- Scope for ingest: `records:write`.
- Enrolment route: `POST /api/v1/devices/enroll`.
- The tenant used for database routing comes only from the verified `tid`.

## Consequences

- Verification needs only the public JWK (cached), so a leaked verifier config cannot mint tokens.
- One Key Vault call per issued token. Tokens are issued only at enrolment, so the cost and latency are negligible.
- We assemble the JWS ourselves (Key Vault returns the raw R||S signature), so this code needs its own tests.
- Option 3 is simpler but puts the private key in Function memory, and any identity that can read the secret can mint tokens.

## Evidence

Phase 3 Vitest suite: expired token, wrong `aud`/`iss`, `alg: none`, HS256 signed with the public key (algorithm confusion), revoked device, tenant mismatch. All must get 401.
