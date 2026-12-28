/**
 * @fileoverview Dataset metadata request shape, validation and HTTP failure handling.
 * @module tests/services/rplumber/dataset-codes.test
 */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createFetchMock, createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { RplumberClient } from '@/services/rplumber/rplumber-client.js';
import {
  clientOptions,
  structureResponse,
  TEST_USER_AGENT,
} from '../../helpers/ilostat-upstream.js';
import { guardNetwork } from '../../helpers/network-guard.js';

guardNetwork();
const id = 'UNE_DEAP_SEX_AGE_RT_A';
const clients: RplumberClient[] = [];
afterEach(() => {
  for (const client of clients.splice(0)) client.dispose();
});

function setup(respond: () => Response) {
  const http = createFetchMock([{ match: () => true, respond }]);
  const client = new RplumberClient(
    clientOptions(http.fetch, { retry: { maxRetries: 2, baseDelayMs: 0, deadlineMs: 5000 } }),
  );
  clients.push(client);
  return { http, client };
}

describe('RplumberClient.getDatasetCodes', () => {
  it('requests JSON records for one dataset slot and keeps first occurrence order', async () => {
    const { client, http } = setup(() =>
      Response.json([{ code: 'USA', label: 'United States' }, { code: 'KEN' }, { code: 'USA' }]),
    );
    expect(await client.getDatasetCodes(id, 'ref_area', createMockContext())).toEqual([
      'USA',
      'KEN',
    ]);
    const request = http.calls[0]?.request;
    expect(request?.url).toBe(
      'https://rplumber.ilo.org/metadata/dataset?id=UNE_DEAP_SEX_AGE_RT_A&var=ref_area&format=.json',
    );
    expect(request?.headers.get('accept')).toBe('application/json');
    expect(request?.headers.get('accept-language')).toBe('en');
    expect(request?.headers.get('user-agent')).toBe(TEST_USER_AGENT);
  });
  it.each(['../../path', 'UNE%2FDEAP', 'A+B', 'BAD\nID'])(
    'refuses malformed upstream dataset ID %s before fetching',
    async (input) => {
      const { client, http } = setup(() => structureResponse([]));
      await expect(client.getDatasetCodes(input, 'sex', createMockContext())).rejects.toMatchObject(
        { code: JsonRpcErrorCode.SerializationError },
      );
      expect(http.calls).toHaveLength(0);
    },
  );
  it.each([
    '<html>',
    '{}',
    '[{}]',
    '[{"code":123}]',
    '[{"code":"USA"},{"code":"usa"}]',
    '[{"code":"KEN/.."}]',
    '[{"code":""}]',
  ])('rejects malformed area lists as a whole without retrying %s', async (body) => {
    const { client, http } = setup(() => new Response(body));
    await expect(client.getDatasetCodes(id, 'ref_area', createMockContext())).rejects.toMatchObject(
      { code: JsonRpcErrorCode.SerializationError },
    );
    expect(http.calls).toHaveLength(1);
  });
  it('distinguishes a missing dictionary from an empty slot', async () => {
    const { client, http } = setup(() =>
      Response.json({ error: 'Dataset dictionary not found' }, { status: 404 }),
    );
    expect(await client.getDatasetCodes(id, 'sex', createMockContext())).toBeUndefined();
    expect(http.calls).toHaveLength(1);
    const empty = setup(() => structureResponse([]));
    expect(await empty.client.getDatasetCodes(id, 'classif2', createMockContext())).toEqual([]);
  });
  it.each([
    [410, 1, JsonRpcErrorCode.InvalidRequest],
    [500, 3, JsonRpcErrorCode.ServiceUnavailable],
  ])('propagates HTTP %i without exposing its body', async (status, attempts, code) => {
    const { client, http } = setup(() => new Response('internal details', { status }));
    await expect(client.getDatasetCodes(id, 'sex', createMockContext())).rejects.toMatchObject({
      code,
      message: expect.not.stringContaining('internal details'),
    });
    expect(http.calls).toHaveLength(attempts);
  });
});
