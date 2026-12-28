/**
 * @fileoverview Dataset dictionaries at the HTTP boundary. Callers share a fetch across
 * independent deadlines and cancellations. A missing dictionary has the success TTL.
 * @module tests/services/structure/structure-service.test
 */
import {
  createFetchMock,
  createMockContext,
  type FetchMockRoute,
  runToolContract,
} from '@cyanheads/mcp-ts-core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { queryIndicatorTool } from '@/mcp-server/tools/definitions/query-indicator.tool.js';
import { disposeIlostatServices } from '@/services/ilostat-services.js';
import { RplumberClient } from '@/services/rplumber/rplumber-client.js';
import { StructureService } from '@/services/structure/structure-service.js';
import type { UpstreamClientOptions } from '@/services/upstream/upstream-http.js';
import {
  clientOptions,
  fixtureText,
  hangingFetch,
  INDICATOR_CSV,
  indicatorDataRoute,
  observationCatalogFixture,
  structureFixtureRoutes,
  structureResponse,
  structureRoute,
  tooManyRequests,
  wireServices,
} from '../../helpers/ilostat-upstream.js';
import { guardNetwork } from '../../helpers/network-guard.js';

guardNetwork();
const annual = { id: 'UNE_DEAP_SEX_AGE_RT_A', lastUpdate: '2026-09-24T07:11:06' };
const monthly = { ...annual, id: 'UNE_DEAP_SEX_AGE_RT_M' };
const later = { ...annual, lastUpdate: '2026-09-25T00:00:00' };
const disposables: { dispose(): void }[] = [];

afterEach(() => {
  disposeIlostatServices();
  for (const item of disposables.splice(0)) item.dispose();
  vi.useRealTimers();
});

function setup(routes: FetchMockRoute[] = [], options: Partial<UpstreamClientOptions> = {}) {
  const http = createFetchMock([...routes, ...structureFixtureRoutes()]);
  const rplumber = new RplumberClient(clientOptions(http.fetch, options));
  let nowMs = 0;
  const structure = new StructureService({ rplumber, maxEntries: 3, now: () => new Date(nowMs) });
  disposables.push(structure, rplumber);
  return {
    http,
    structure,
    advance: (ms: number) => {
      nowMs += ms;
    },
  };
}

describe('StructureService', () => {
  it('returns completed rows and unknown coverage when the query deadline expires first', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const started = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<Response>();
    wireServices({
      fixture: observationCatalogFixture(),
      observations: { latestDeadlineMs: 200 },
      routes: [
        indicatorDataRoute(fixtureText(INDICATOR_CSV.uneDeap)),
        structureRoute(
          annual.id,
          () => {
            started.resolve();
            return gate.promise;
          },
          'ref_area',
        ),
      ],
    });
    const pending = runToolContract(queryIndicatorTool, {
      dataset_ids: [annual.id],
      ref_areas: ['USA', 'JOR'],
      time: '2025',
    });
    await started.promise;
    await vi.advanceTimersByTimeAsync(200);
    const result = await pending;
    gate.resolve(structureResponse(['USA']));
    expect(result.structuredContent).toMatchObject({
      rows: expect.arrayContaining([expect.objectContaining({ ref_area: 'USA' })]),
      summary: { complete: true, areas_without_rows: [{ ref_area: 'JOR', reason: 'no_rows' }] },
      notice: expect.stringContaining('is unavailable'),
    });
    expect(
      result.content.some(
        (block) => block.type === 'text' && block.text.includes('is unavailable'),
      ),
    ).toBe(true);
  });

  it('fetches each requested slot once across overlapping lookups, isolated by dataset revision', async () => {
    const { http, structure } = setup();
    const ctx = createMockContext();
    const [a, b] = await Promise.all([
      structure.lookup(annual, ['classif1', 'sex', 'sex'], ctx),
      structure.lookup(annual, ['sex', 'ref_area'], ctx),
    ]);
    expect(a.sex).toBe(b.sex);
    expect(a.sex?.size).toBe(4);
    expect(a.classif1?.size).toBe(7);
    expect(b.ref_area?.size).toBe(5);
    expect(http.calls).toHaveLength(3);
    expect((await structure.lookup(annual, ['sex'], ctx)).sex).toBe(a.sex);
    expect((await structure.lookup(monthly, ['sex'], ctx)).sex?.size).toBe(3);
    await structure.lookup(later, ['sex'], ctx);
    expect(http.calls).toHaveLength(5);
    await structure.lookup(annual, ['sex'], ctx);
    expect(http.calls).toHaveLength(5);
    await structure.lookup(annual, ['classif1'], ctx);
    expect(http.calls).toHaveLength(6);
  });

  it.each([annual.id, 'MISSING_NOC_RT_A'])(
    'expires definitive %s at 24 hours or a changed last_update',
    async (id) => {
      const { structure, http, advance } = setup();
      const read = (lastUpdate: string) =>
        structure.lookup({ id, lastUpdate }, ['ref_area'], createMockContext());
      const result = await read(annual.lastUpdate);
      expect(result.ref_area?.size).toBe(id === annual.id ? 5 : undefined);
      advance(86_399_999);
      await read(annual.lastUpdate);
      expect(http.calls).toHaveLength(1);
      advance(1);
      await read(annual.lastUpdate);
      await read(later.lastUpdate);
      expect(http.calls).toHaveLength(3);
    },
  );

  it.each([
    ['rate limit', () => tooManyRequests('30')],
    ['server error', () => new Response('down', { status: 503 })],
    ['malformed row', () => Response.json([{ code: 'USA' }, {}])],
    ['empty list', () => structureResponse([])],
  ] as const)('remembers a %s for 60 seconds while keeping the other lists', async (_, fail) => {
    let down = true;
    const { structure, http, advance } = setup([
      structureRoute(annual.id, () => (down ? fail() : structureResponse(['KEN'])), 'ref_area'),
    ]);
    const read = () => structure.lookup(annual, ['sex', 'ref_area'], createMockContext());
    const first = await read();
    expect(first.ref_area).toBeUndefined();
    expect(first.sex?.has('SEX_T')).toBe(true);
    down = false;
    advance(59_999);
    expect(await read()).toEqual(first);
    expect(http.calls).toHaveLength(2);
    advance(1);
    expect((await read()).ref_area).toEqual(new Set(['KEN']));
    advance(600_000);
    expect((await read()).ref_area).toEqual(new Set(['KEN']));
    expect(http.calls).toHaveLength(3);
  });

  it('rechecks a failed lookup as soon as its dataset revision changes', async () => {
    const { structure, http } = setup([
      structureRoute(annual.id, () => new Response(null, { status: 503 })),
    ]);
    for (const dataset of [annual, later])
      await structure.lookup(dataset, ['sex'], createMockContext());
    expect(http.calls).toHaveLength(2);
  });

  it('does not start a fetch for an expired deadline or cancelled caller', async () => {
    const { structure, http } = setup();
    const signal = AbortSignal.abort(new Error('stopped'));
    await expect(structure.lookup(annual, ['sex'], { signal })).rejects.toThrow('stopped');
    expect(await structure.lookup(annual, ['sex'], createMockContext(), signal)).toEqual({});
    expect(http.calls).toHaveLength(0);
  });

  it('separates a timed-out waiter and a cancelled caller from the shared successful request', async () => {
    const gate = Promise.withResolvers<Response>();
    const { structure, http } = setup([structureRoute(annual.id, () => gate.promise)]);
    const deadline = new AbortController();
    const caller = new AbortController();
    const waiting = structure.lookup(annual, ['sex'], createMockContext(), deadline.signal);
    const cancelled = structure.lookup(annual, ['sex'], { signal: caller.signal });
    const successful = structure.lookup(annual, ['sex'], createMockContext());
    deadline.abort();
    caller.abort(new Error('cancelled'));
    await expect(cancelled).rejects.toThrow('cancelled');
    expect(await waiting).toEqual({});
    gate.resolve(structureResponse(['SEX_T']));
    expect((await successful).sex).toEqual(new Set(['SEX_T']));
    expect((await structure.lookup(annual, ['sex'], createMockContext())).sex?.has('SEX_T')).toBe(
      true,
    );
    expect(http.calls).toHaveLength(1);
  });

  it('rejects in-flight and subsequent lookups after shutdown', async () => {
    const { structure } = setup([], { fetch: hangingFetch().fetch });
    const read = () => structure.lookup(annual, ['sex'], createMockContext());
    const pending = read();
    structure.dispose();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await expect(read()).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('bounds all slots by one window across the shared queue and a stalled fetch', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const upstream = hangingFetch();
    const { structure } = setup([], {
      fetch: upstream.fetch,
      pacing: { limits: [], maxConcurrent: 1, minStartGapMs: 500, maxWaitMs: 15000 },
      retry: { maxRetries: 2, baseDelayMs: 1000, deadlineMs: 45000 },
      timeouts: { headersMs: 30000, stallMs: 30000, bodyMs: 45000 },
    });
    const read = () =>
      structure.lookup(annual, ['sex', 'ref_area', 'classif1'], createMockContext());
    const pending = read();
    await vi.advanceTimersByTimeAsync(14999);
    expect(upstream.signals[0]?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toEqual({});
    expect(upstream.signals.every((signal) => signal.aborted)).toBe(true);
    const calls = upstream.urls.length;
    expect(await read()).toEqual({});
    expect(upstream.urls).toHaveLength(calls);
  });
});
