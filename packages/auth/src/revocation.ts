// Revocation list (ADR-0002): IDs of revoked subjects (devices) and tokens, loaded from a
// store and cached in memory. A revoked device gets 401 within one refresh interval.
export interface RevocationList {
  /** Throws RevocationUnavailableError when the list cannot be trusted (never loaded, too stale). */
  isRevoked(subject: string, tokenId: string): boolean;
  /** Loads now; call once at start-up so the first request is not served from an empty list. */
  refresh(): Promise<void>;
}

export interface RevokedIds {
  subjects: Iterable<string>;
  tokenIds: Iterable<string>;
}

/**
 * The list could not be loaded, or is older than `maxStaleMs`. Callers answer 503, not 401:
 * a 401 makes the tablet drop its token and ask for enrolment, which an outage must not cause.
 */
export class RevocationUnavailableError extends Error {
  constructor() {
    super("Revocation list unavailable");
    this.name = "RevocationUnavailableError";
  }
}

/**
 * Keeps the last good list if a reload fails (otherwise a storage hiccup would block every
 * tablet). `maxStaleMs` bounds that: past it, requests fail closed with
 * RevocationUnavailableError (503) until a reload succeeds.
 */
export function cachedRevocationList(
  load: () => Promise<RevokedIds>,
  opts: {
    refreshMs?: number;
    maxStaleMs?: number;
    onError?: (err: unknown) => void;
  } = {},
): RevocationList {
  const refreshMs = opts.refreshMs ?? 60_000;
  const maxStaleMs = opts.maxStaleMs ?? 15 * 60_000;
  let subjects = new Set<string>();
  let tokenIds = new Set<string>();
  let loadedAt = 0;
  let inflight: Promise<void> | undefined;

  const refresh = async () => {
    inflight ??= (async () => {
      try {
        const ids = await load();
        subjects = new Set(ids.subjects);
        tokenIds = new Set(ids.tokenIds);
        loadedAt = Date.now();
      } catch (err) {
        opts.onError?.(err);
      } finally {
        inflight = undefined;
      }
    })();
    return inflight;
  };

  return {
    refresh,
    isRevoked(subject, tokenId) {
      const age = Date.now() - loadedAt;
      if (age > refreshMs) void refresh(); // background; this request uses the current list
      if (loadedAt === 0 || age > maxStaleMs)
        throw new RevocationUnavailableError(); // fail closed
      return subjects.has(subject) || tokenIds.has(tokenId);
    },
  };
}

/** For phase 1 and tests: nothing is revoked. */
export const noRevocations: RevocationList = {
  isRevoked: () => false,
  refresh: async () => {},
};
