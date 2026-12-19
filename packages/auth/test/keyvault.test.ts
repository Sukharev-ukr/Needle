// Key Vault paths with a fake vault that behaves like the real one: versions are 32 hex
// chars, sign() hashes with SHA-256 and returns R || S.
import {
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  type KeyObject,
} from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  createVerifier,
  issueToken,
  keyVaultKeySource,
  keyVaultSigner,
  kidFromKeyId,
  type KeyVaultKeys,
} from "../src/index.js";
import { AUD, ISS, TENANT_A } from "./helpers.js";

class FakeVault implements KeyVaultKeys {
  versions = new Map<string, { privateKey: KeyObject; enabled: boolean }>();
  latest = "";
  lookups = 0;
  derSignatures = false;

  rotate(): string {
    const version = randomBytes(16).toString("hex");
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    this.versions.set(version, { privateKey, enabled: true });
    this.latest = version;
    return version;
  }
  async latestKeyId() {
    return `https://kv-test.vault.azure.net/keys/token-signing/${this.latest}`;
  }
  async publicKey(version: string) {
    this.lookups += 1;
    const v = this.versions.get(version);
    if (!v || !v.enabled) return null;
    const jwk = createPublicKey(v.privateKey).export({ format: "jwk" });
    return {
      x: Buffer.from(jwk.x!, "base64url"),
      y: Buffer.from(jwk.y!, "base64url"),
    };
  }
  async sign(keyId: string, data: Uint8Array) {
    const v = this.versions.get(kidFromKeyId(keyId))!;
    return new Uint8Array(
      sign("sha256", data, {
        key: v.privateKey,
        dsaEncoding: this.derSignatures ? "der" : "ieee-p1363",
      }),
    );
  }
}

const issue = (vault: FakeVault) =>
  issueToken(keyVaultSigner(vault, 0), {
    issuer: ISS,
    audience: AUD,
    subject: TENANT_A,
    tenantId: TENANT_A,
    scopes: ["records:write"],
    ttlSeconds: 600,
  });

describe("Key Vault signer and key source", () => {
  it("round-trips: signed in the vault, verified with the vault's public key", async () => {
    const vault = new FakeVault();
    const version = vault.rotate();
    const { token, kid } = await issue(vault);
    expect(kid).toBe(version);
    const v = createVerifier({
      issuer: ISS,
      audience: AUD,
      keys: keyVaultKeySource(vault),
    });
    await expect(v.verify(token)).resolves.toMatchObject({
      tenantId: TENANT_A,
      keyId: version,
    });
  });

  it("rotation: tokens from the old and the new version both verify", async () => {
    const vault = new FakeVault();
    vault.rotate();
    const old = await issue(vault);
    vault.rotate();
    const fresh = await issue(vault);
    expect(fresh.kid).not.toBe(old.kid);
    const v = createVerifier({
      issuer: ISS,
      audience: AUD,
      keys: keyVaultKeySource(vault),
    });
    await expect(v.verify(old.token)).resolves.toBeTruthy();
    await expect(v.verify(fresh.token)).resolves.toBeTruthy();
  });

  it("a disabled version stops verifying (emergency revocation of a key)", async () => {
    const vault = new FakeVault();
    const version = vault.rotate();
    const { token } = await issue(vault);
    vault.versions.get(version)!.enabled = false;
    const v = createVerifier({
      issuer: ISS,
      audience: AUD,
      keys: keyVaultKeySource(vault),
    });
    await expect(v.verify(token)).rejects.toMatchObject({
      reason: "unknown_key",
    });
  });

  it("does not look up the same unknown kid twice within the negative cache", async () => {
    const vault = new FakeVault();
    vault.rotate();
    const source = keyVaultKeySource(vault, 60_000);
    const unknown = "0".repeat(32);
    expect(await source.getKey(unknown)).toBeNull();
    expect(await source.getKey(unknown)).toBeNull();
    expect(vault.lookups).toBe(1);
    expect(await source.getKey("not-a-version")).toBeNull();
    expect(vault.lookups).toBe(1);
  });

  it("refuses a DER signature (would produce a token nobody can verify)", async () => {
    const vault = new FakeVault();
    vault.rotate();
    vault.derSignatures = true;
    await expect(issue(vault)).rejects.toThrow(/64 bytes/);
  });
});
