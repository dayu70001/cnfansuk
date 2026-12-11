// Bounded concurrency helpers for the media upload pipeline.
// Kept dependency-free so the queueing rules can be unit tested in Node.

export type MediaQueueConfig = {
  /** Files uploaded at the same time by a batch. */
  fileConcurrency: number;
  /** Image decode + hash + WebP encode work allowed at the same time. */
  prepareConcurrency: number;
  /** Chunk PUTs of one oversized file allowed at the same time. */
  chunkConcurrency: number;
  /** Hard ceiling for in-flight upload API requests across all files. */
  requestConcurrency: number;
  /** Extra attempts for temporary network or 5xx failures. */
  retryAttempts: number;
};

export const mediaQueueConfig: MediaQueueConfig = {
  fileConcurrency: 4,
  prepareConcurrency: 2,
  chunkConcurrency: 2,
  requestConcurrency: 6,
  retryAttempts: 2,
};

export function createLimiter(limit: number) {
  const max = Math.max(1, Math.floor(limit));
  let active = 0;
  const waiting: Array<() => void> = [];
  async function acquire() {
    if (active < max) { active += 1; return; }
    // The releasing task hands its slot over directly, so `active` stays accurate.
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  function release() {
    const next = waiting.shift();
    if (next) next();
    else active -= 1;
  }
  return async function run<T>(task: () => Promise<T>): Promise<T> {
    await acquire();
    try { return await task(); }
    finally { release(); }
  };
}

export type PoolResult<R> = { index: number; ok: true; value: R } | { index: number; ok: false; error: unknown };

/**
 * Runs a worker over items with a fixed number of in-flight tasks.
 * Items start in array order and a slot is refilled as soon as one settles,
 * so a slow file never blocks the rest of the batch. A failure never stops the pool.
 */
export async function runPool<T, R>(
  items: readonly T[],
  worker: (item: T, index: number) => Promise<R>,
  concurrency: number,
): Promise<Array<PoolResult<R>>> {
  const results: Array<PoolResult<R>> = new Array(items.length);
  let cursor = 0;
  const size = Math.max(1, Math.min(Math.floor(concurrency) || 1, items.length || 1));
  async function runner() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      try {
        results[index] = { index, ok: true, value: await worker(items[index], index) };
      } catch (error) {
        results[index] = { index, ok: false, error };
      }
    }
  }
  await Promise.all(Array.from({ length: size }, runner));
  return results;
}

/**
 * Lets callers run a critical step in ordinal order even when they arrive out of
 * order. Ordinal n starts only after ordinal n-1 has finished (or failed), so a
 * caller that never reaches the step must still run a no-op for its ordinal.
 */
export function createOrderedExecutor() {
  const gates = new Map<number, { promise: Promise<void>; resolve: () => void }>();
  function gate(ordinal: number) {
    let entry = gates.get(ordinal);
    if (!entry) {
      let resolve!: () => void;
      const promise = new Promise<void>((done) => { resolve = done; });
      entry = { promise, resolve };
      gates.set(ordinal, entry);
    }
    return entry;
  }
  return async function runOrdered<T>(ordinal: number, task: () => Promise<T>): Promise<T> {
    if (ordinal > 0) await gate(ordinal - 1).promise;
    try { return await task(); }
    finally { gate(ordinal).resolve(); }
  };
}

const PERMANENT_STATUSES = new Set([400, 401, 403, 404, 409, 410, 413, 415, 422]);

/** Network failures and temporary server errors are worth retrying; business errors are not. */
export function isTransientFailure(error: unknown) {
  const status = (error as { status?: unknown } | null)?.status;
  if (typeof status === "number") {
    if (PERMANENT_STATUSES.has(status)) return false;
    return status === 0 || status === 408 || status === 425 || status === 429 || status >= 500;
  }
  return error instanceof TypeError;
}

export async function withRetry<T>(task: () => Promise<T>, attempts: number, delayMs = 400): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try { return await task(); }
    catch (error) {
      if (attempt >= attempts || !isTransientFailure(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, delayMs * 2 ** attempt));
    }
  }
}

export function summarizeProgress(items: ReadonlyArray<{ status: string; percent: number }>) {
  const total = items.length;
  const count = (status: string) => items.filter((item) => item.status === status).length;
  const finished = count("done");
  const failed = count("failed");
  const running = count("original") + count("preview");
  const percent = total ? items.reduce((sum, item) => sum + item.percent, 0) / total : 0;
  return {
    total, finished, failed, running,
    waiting: total - finished - failed - running,
    original: count("original"), preview: count("preview"),
    percent: Math.max(0, Math.min(100, Math.round(percent))),
  };
}
