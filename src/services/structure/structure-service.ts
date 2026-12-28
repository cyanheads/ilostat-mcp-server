/**
 * @fileoverview Dataset-specific dictionaries, shared across describe, query and compare.
 * Cache each list independently so an unavailable area list never hides a usable default.
 * @module services/structure/structure-service
 */

import type { Context } from '@cyanheads/mcp-ts-core';
import { serializationError } from '@cyanheads/mcp-ts-core/errors';
import { logger, requestContextService, withExtra } from '@cyanheads/mcp-ts-core/utils';
import type { Dataset } from '@/services/catalog/types.js';
import type { DatasetSlot, RplumberClient } from '@/services/rplumber/rplumber-client.js';
import { waitFor } from '@/services/wait.js';

/** Only successfully loaded slots are present. Codes retain the dataset dictionary's order. */
export type DatasetLists = Partial<Record<DatasetSlot, ReadonlySet<string>>>;
type Revision = Pick<Dataset, 'id' | 'lastUpdate'>;
type Codes = ReadonlySet<string> | undefined;

interface StructureServiceOptions {
  maxEntries?: number;
  now?: () => Date;
  rplumber: RplumberClient;
  ttlMs?: number;
}

const SUCCESS_TTL_MS = 24 * 60 * 60 * 1000;
const FAILURE_TTL_MS = 60_000;
// One pacer queue window, including retries. Leave room for compare's data read.
const METADATA_TIMEOUT_MS = 15_000;

/** One shared fetch per dataset revision and slot. A caller can stop waiting independently. */
export class StructureService {
  private readonly cache = new Map<string, { expiresAt: number; value: Codes }>();
  private readonly inFlight = new Map<string, Promise<Codes>>();
  private readonly lifetime = new AbortController();
  private readonly maxEntries: number;
  private readonly now: () => Date;
  private readonly ttlMs: number;
  private readonly rplumber: RplumberClient;

  constructor(options: StructureServiceOptions) {
    this.maxEntries = options.maxEntries ?? 500;
    this.now = options.now ?? (() => new Date());
    this.ttlMs = options.ttlMs ?? SUCCESS_TTL_MS;
    this.rplumber = options.rplumber;
  }

  /** Cancels all shared requests on server shutdown. */
  dispose(): void {
    this.lifetime.abort();
  }

  /** A depleted call budget leaves unfinished slots unknown. Caller cancellation still rejects. */
  async lookup(
    dataset: Revision,
    slots: readonly DatasetSlot[],
    ctx: Pick<Context, 'signal'>,
    deadline?: AbortSignal,
  ): Promise<DatasetLists> {
    ctx.signal.throwIfAborted();
    this.lifetime.signal.throwIfAborted();
    const lists: DatasetLists = {};
    if (!slots.length || deadline?.aborted) return lists;
    const signal = deadline ? AbortSignal.any([ctx.signal, deadline]) : ctx.signal;
    await Promise.all(
      [...new Set(slots)].map(async (slot) => {
        const key = `${dataset.id}|${dataset.lastUpdate}|${slot}`;
        const cached = this.cache.get(key);
        if (cached && this.now().getTime() < cached.expiresAt) {
          this.cache.delete(key);
          this.cache.set(key, cached);
          if (cached.value) lists[slot] = cached.value;
          return;
        }
        let flight = this.inFlight.get(key);
        if (!flight) {
          flight = this.fetch(key, dataset.id, slot).finally(() => this.inFlight.delete(key));
          this.inFlight.set(key, flight);
        }
        try {
          const codes = await waitFor(flight, { signal });
          if (codes) lists[slot] = codes;
        } catch (error) {
          ctx.signal.throwIfAborted();
          if (!deadline?.aborted) throw error;
        }
      }),
    );
    ctx.signal.throwIfAborted();
    this.lifetime.signal.throwIfAborted();
    return lists;
  }

  private async fetch(key: string, id: string, slot: DatasetSlot): Promise<Codes> {
    const budget = new AbortController();
    const timer = setTimeout(
      () => budget.abort(new DOMException('Metadata deadline exceeded', 'TimeoutError')),
      METADATA_TIMEOUT_MS,
    );
    const scope = {
      ...requestContextService.createRequestContext({ operation: 'ilostat-dataset-metadata' }),
      signal: AbortSignal.any([this.lifetime.signal, budget.signal]),
    };
    let value: Codes;
    let ttl = this.ttlMs;
    try {
      const codes = await this.rplumber.getDatasetCodes(id, slot, scope);
      // A 404 definitively lacks a dictionary. A 200 [] for a required slot conflicts with the catalog.
      if (codes?.length === 0)
        throw serializationError('Empty dictionary for an applicable dataset slot.');
      if (codes) value = new Set(codes);
    } catch (error) {
      this.lifetime.signal.throwIfAborted();
      ttl = FAILURE_TTL_MS;
      logger.warning(
        'ILOSTAT dataset metadata unavailable.',
        withExtra(scope, {
          id,
          slot,
          error: error instanceof Error ? error.name : String(error),
        }),
      );
    } finally {
      clearTimeout(timer);
    }
    this.lifetime.signal.throwIfAborted();
    this.cache.delete(key);
    this.cache.set(key, { value, expiresAt: this.now().getTime() + ttl });
    while (this.cache.size > this.maxEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
    return value;
  }
}
