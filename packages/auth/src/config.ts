// Builds signer and verifier from app settings (names: docs/app-settings.md).
// Azure: TOKEN_KEY_ID (Key Vault key URI, set by Bicep). Local: TOKEN_LOCAL_*_JWK.
import { DefaultAzureCredential } from "@azure/identity";
import type { JWK } from "jose";
import {
  azureKeyVaultKeys,
  keyVaultKeySource,
  keyVaultSigner,
} from "./keyvault.js";
import { localKeySource, localSigner } from "./local.js";
import type { Signer } from "./signer.js";
import type { KeySource } from "./verify.js";

export interface TokenSettings {
  issuer: string;
  audience: string;
  keys: KeySource;
  /** Only where tokens are issued (enrolment). */
  signer?: Signer;
}

type Env = Record<string, string | undefined>;

const required = (env: Env, name: string): string => {
  const value = env[name];
  if (!value) throw new Error(`App setting ${name} is not set`);
  return value;
};

const parseJwk = (env: Env, name: string): JWK => {
  try {
    return JSON.parse(required(env, name)) as JWK;
  } catch (err) {
    throw new Error(`App setting ${name} is not valid JSON`, { cause: err });
  }
};

export function tokenSettingsFromEnv(
  env: Env = process.env,
  withSigner = false,
): TokenSettings {
  const issuer = required(env, "JWT_ISSUER");
  const audience = required(env, "JWT_AUDIENCE");
  if (env.TOKEN_KEY_ID) {
    const kv = azureKeyVaultKeys(
      env.TOKEN_KEY_ID,
      new DefaultAzureCredential(),
    );
    return {
      issuer,
      audience,
      keys: keyVaultKeySource(kv),
      ...(withSigner ? { signer: keyVaultSigner(kv) } : {}),
    };
  }
  if (env.WEBSITE_INSTANCE_ID) {
    // Running in Azure without a Key Vault key: refuse rather than fall back to local keys.
    throw new Error("TOKEN_KEY_ID is required in Azure");
  }
  return {
    issuer,
    audience,
    keys: localKeySource([parseJwk(env, "TOKEN_LOCAL_PUBLIC_JWK")]),
    ...(withSigner
      ? { signer: localSigner(parseJwk(env, "TOKEN_LOCAL_PRIVATE_JWK")) }
      : {}),
  };
}
