// Azure Key Vault: sign with the vault's `sign` operation (the private key never leaves
// the vault) and verify with the public key read from the vault (ADR-0012).
// The Function App identity needs the "Key Vault Crypto User" role.
import type { TokenCredential } from "@azure/core-auth";
import {
  CryptographyClient,
  KeyClient,
  parseKeyVaultKeyIdentifier,
} from "@azure/keyvault-keys";
import { base64url, importJWK, type JWK } from "jose";
import type { Signer } from "./signer.js";
import type { KeySource } from "./verify.js";

/** The minimum this module needs from Key Vault; tests pass a fake. */
export interface KeyVaultKeys {
  /** Full ID of the newest enabled version, e.g. https://v.vault.azure.net/keys/name/<version>. */
  latestKeyId(): Promise<string>;
  /** Public JWK (x, y as bytes) of one version, or null if it does not exist or is disabled. */
  publicKey(version: string): Promise<{ x: Uint8Array; y: Uint8Array } | null>;
  /**
   * ES256 over the data. The SDK's signData hashes locally (SHA-256) and sends only the
   * digest to the vault; the vault returns R || S (JWS format, RFC 7518 section 3.4).
   */
  sign(keyId: string, data: Uint8Array): Promise<Uint8Array>;
}

/** kid = Key Vault key version (last path segment of the key ID). */
export const kidFromKeyId = (keyId: string): string => {
  const { version } = parseKeyVaultKeyIdentifier(keyId);
  if (!version) throw new Error(`Key ID has no version: ${keyId}`);
  return version;
};

export function azureKeyVaultKeys(
  keyId: string,
  credential: TokenCredential,
): KeyVaultKeys {
  const { vaultUrl, name } = parseKeyVaultKeyIdentifier(keyId);
  const keys = new KeyClient(vaultUrl, credential);
  const crypto = new Map<string, CryptographyClient>();
  return {
    async latestKeyId() {
      const key = await keys.getKey(name);
      if (!key.id) throw new Error(`Key ${name} has no ID`);
      return key.id;
    },
    async publicKey(version) {
      try {
        const key = await keys.getKey(name, { version });
        if (key.properties.enabled === false || !key.key?.x || !key.key?.y)
          return null;
        return { x: key.key.x, y: key.key.y };
      } catch (err) {
        if ((err as { statusCode?: number }).statusCode === 404) return null;
        throw err;
      }
    },
    async sign(versionedKeyId, data) {
      let client = crypto.get(versionedKeyId);
      if (!client) {
        client = new CryptographyClient(versionedKeyId, credential);
        crypto.set(versionedKeyId, client);
      }
      const result = await client.signData("ES256", data);
      return result.result;
    },
  };
}

/** Signs with the newest key version; re-reads the version every `refreshMs` (rotation). */
export function keyVaultSigner(
  kv: KeyVaultKeys,
  refreshMs = 60 * 60 * 1000,
): Signer {
  let cached: { keyId: string; at: number } | undefined;
  const ids = new Map<string, string>();
  return {
    async keyId() {
      if (!cached || Date.now() - cached.at > refreshMs) {
        cached = { keyId: await kv.latestKeyId(), at: Date.now() };
      }
      const kid = kidFromKeyId(cached.keyId);
      ids.set(kid, cached.keyId);
      return kid;
    },
    async sign(kid, signingInput) {
      const keyId = ids.get(kid);
      if (!keyId) throw new Error(`Unknown kid ${kid}; call keyId() first`);
      return kv.sign(keyId, signingInput);
    },
  };
}

/**
 * Verification keys from Key Vault, cached per version. An unknown kid is looked up at most
 * once per `negativeCacheMs`, so random kids cannot hammer the vault.
 */
export function keyVaultKeySource(
  kv: KeyVaultKeys,
  negativeCacheMs = 60 * 1000,
): KeySource {
  const found = new Map<string, Promise<CryptoKey | Uint8Array>>();
  const missing = new Map<string, number>();
  return {
    async getKey(kid) {
      if (!/^[0-9a-f]{32}$/i.test(kid)) return null; // Key Vault versions are 32 hex chars
      const hit = found.get(kid);
      if (hit) return hit;
      const missedAt = missing.get(kid);
      if (missedAt !== undefined && Date.now() - missedAt < negativeCacheMs)
        return null;
      const pub = await kv.publicKey(kid);
      if (!pub) {
        missing.set(kid, Date.now());
        return null;
      }
      const jwk: JWK = {
        kty: "EC",
        crv: "P-256",
        x: base64url.encode(pub.x),
        y: base64url.encode(pub.y),
      };
      const key = importJWK(jwk, "ES256") as Promise<CryptoKey | Uint8Array>;
      found.set(kid, key);
      return key;
    },
  };
}
