/**
 * @fileoverview Length caps on every free-text and code string input, and the
 * count policies for page and SQL inputs.
 * The row-paging inputs of query and compare reject a count below their minimum
 * or a fraction the same way, and the query `limit` advertises no maximum.
 * @module tests/tools/input-caps.test
 */

import { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { describe, expect, it, vi } from 'vitest';
import { compareGeographiesTool } from '@/mcp-server/tools/definitions/compare-geographies.tool.js';
import { dataframeQueryTool } from '@/mcp-server/tools/definitions/dataframe-query.tool.js';
import { describeIndicatorTool } from '@/mcp-server/tools/definitions/describe-indicator.tool.js';
import { listReferenceTool } from '@/mcp-server/tools/definitions/list-reference.tool.js';
import { queryIndicatorTool } from '@/mcp-server/tools/definitions/query-indicator.tool.js';
import { searchIndicatorsTool } from '@/mcp-server/tools/definitions/search-indicators.tool.js';
import { guardNetwork } from '../helpers/network-guard.js';

guardNetwork();

type AnyTool = Parameters<typeof runToolContract>[0];

interface CapCase {
  /** Arguments carrying `value` in the capped field. */
  args: (value: string) => Record<string, unknown>;
  max: number;
  /** The issue path: the field, plus the element index for an array input. */
  path: (string | number)[];
  tool: AnyTool;
}

const UNE = 'UNE_DEAP_SEX_AGE_RT_A';
const TOPIC = { topic: 'classifications' };
const COMPARE = { dataset_id: UNE, ref_areas: ['USA'] };

const CASES: CapCase[] = [
  { tool: searchIndicatorsTool, path: ['query'], max: 500, args: (query) => ({ query }) },
  { tool: searchIndicatorsTool, path: ['database'], max: 32, args: (database) => ({ database }) },
  { tool: searchIndicatorsTool, path: ['subject'], max: 32, args: (subject) => ({ subject }) },
  {
    tool: searchIndicatorsTool,
    path: ['breakdown'],
    max: 32,
    args: (breakdown) => ({ breakdown }),
  },
  { tool: searchIndicatorsTool, path: ['measure'], max: 32, args: (measure) => ({ measure }) },
  { tool: searchIndicatorsTool, path: ['cursor'], max: 256, args: (cursor) => ({ cursor }) },
  { tool: listReferenceTool, path: ['filter'], max: 200, args: (filter) => ({ ...TOPIC, filter }) },
  {
    tool: listReferenceTool,
    path: ['codes', 0],
    max: 64,
    args: (code) => ({ ...TOPIC, codes: [code] }),
  },
  {
    tool: listReferenceTool,
    path: ['classification_type'],
    max: 32,
    args: (classification_type) => ({ ...TOPIC, classification_type }),
  },
  { tool: listReferenceTool, path: ['cursor'], max: 256, args: (cursor) => ({ ...TOPIC, cursor }) },
  {
    tool: describeIndicatorTool,
    path: ['dataset_id'],
    max: 200,
    args: (dataset_id) => ({ dataset_id }),
  },
  {
    tool: queryIndicatorTool,
    path: ['dataset_ids', 0],
    max: 64,
    args: (id) => ({ dataset_ids: [id] }),
  },
  {
    tool: queryIndicatorTool,
    path: ['classif1', 0],
    max: 64,
    args: (code) => ({ dataset_ids: [UNE], classif1: [code] }),
  },
  {
    tool: queryIndicatorTool,
    path: ['classif2', 0],
    max: 64,
    args: (code) => ({ dataset_ids: [UNE], classif2: [code] }),
  },
  {
    tool: queryIndicatorTool,
    path: ['sources', 0],
    max: 64,
    args: (code) => ({ dataset_ids: [UNE], sources: [code] }),
  },
  {
    tool: compareGeographiesTool,
    path: ['dataset_id'],
    max: 64,
    args: (dataset_id) => ({ ...COMPARE, dataset_id }),
  },
  {
    tool: compareGeographiesTool,
    path: ['classif1'],
    max: 64,
    args: (classif1) => ({ ...COMPARE, classif1 }),
  },
  {
    tool: compareGeographiesTool,
    path: ['classif2'],
    max: 64,
    args: (classif2) => ({ ...COMPARE, classif2 }),
  },
];

/** A value of `length` characters every one of these fields' patterns accepts. */
const filler = (length: number) => 'A'.repeat(length);

describe.each(CASES.map((entry) => ({ ...entry, field: entry.path.join('.') })))(
  '$tool.name $field (max $max)',
  ({ tool, path, field, max, args }) => {
    it('accepts a value at the cap', () => {
      expect(tool.input.safeParse(args(filler(max))).success).toBe(true);
    });

    it('rejects one character more as invalid arguments naming the field, on both surfaces', async () => {
      const result = await runToolContract(tool, args(filler(max + 1)) as never);
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: {
          code: JsonRpcErrorCode.InvalidParams,
          data: { reason: 'invalid_arguments', issues: [{ code: 'too_big', maximum: max, path }] },
        },
      });
      const text = result.content
        .map((block) => (block.type === 'text' ? block.text : ''))
        .join('');
      expect(text).toContain(`${field}: Too big: expected string to have <=${max} characters`);
    });
  },
);

describe('ilostat_query_indicator dataset_ids (batch ceiling 100)', () => {
  const ids = (count: number) => Array.from({ length: count }, () => UNE);

  it('accepts 100 IDs, counted after the + and , split', () => {
    expect(queryIndicatorTool.input.safeParse({ dataset_ids: ids(100) }).success).toBe(true);
    const joined = Array.from({ length: 50 }, () => `${UNE}+${UNE}`);
    expect(queryIndicatorTool.input.safeParse({ dataset_ids: joined }).success).toBe(true);
  });

  it.each([
    ['101 IDs', ids(101)],
    ['51 joined pairs (102 IDs)', Array.from({ length: 51 }, () => `${UNE},${UNE}`)],
  ])(
    'rejects %s as invalid arguments naming the field, on both surfaces',
    async (_label, dataset_ids) => {
      const result = await runToolContract(queryIndicatorTool, { dataset_ids } as never);
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: {
          code: JsonRpcErrorCode.InvalidParams,
          data: {
            reason: 'invalid_arguments',
            issues: [{ code: 'too_big', maximum: 100, path: ['dataset_ids'] }],
          },
        },
      });
      const text = result.content
        .map((block) => (block.type === 'text' ? block.text : ''))
        .join('');
      expect(text).toContain(
        'dataset_ids: dataset_ids holds at most 100 IDs; each call queries the first 3 distinct datasets and returns the rest as remaining_dataset_ids.',
      );
    },
  );
});

describe.each([
  { tool: searchIndicatorsTool, args: {}, field: 'limit', cap: 50, defaultValue: 10 },
  { tool: listReferenceTool, args: TOPIC, field: 'limit', cap: 500, defaultValue: 50 },
  {
    tool: queryIndicatorTool,
    args: { dataset_ids: [UNE] },
    field: 'limit',
    cap: 5000,
    defaultValue: 50,
  },
  {
    tool: dataframeQueryTool,
    args: { sql: 'SELECT 1' },
    field: 'row_limit',
    cap: 10000,
    defaultValue: 1000,
  },
  {
    tool: dataframeQueryTool,
    args: { sql: 'SELECT 1', row_limit: 10000 },
    field: 'preview',
    cap: 10000,
    defaultValue: undefined,
  },
])('$tool.name $field', ({ tool, args, field, cap, defaultValue }) => {
  it('advertises the default and accepts all larger whole counts', () => {
    const property = z.toJSONSchema(tool.input, { io: 'input' }).properties?.[field];
    expect(property).toMatchObject({ type: 'integer', minimum: field === 'preview' ? 0 : 1 });
    expect(property).not.toHaveProperty('maximum');
    if (defaultValue === undefined) expect(property).not.toHaveProperty('default');
    else expect(property).toHaveProperty('default', defaultValue);
    for (const n of [cap, cap + 1, 1_000_001, 1e20])
      expect(tool.input.safeParse({ ...args, [field]: n }).success).toBe(true);
  });
  it('advertises and enforces the cap when clamping is disabled', async () => {
    vi.resetModules();
    vi.stubEnv('ILOSTAT_CLAMP_LIMITS', 'false');
    try {
      const { buildToolDefinitions } = await import('@/mcp-server/tools/definitions/index.js');
      const strict: AnyTool | undefined = buildToolDefinitions({
        canvasEnabled: true,
        dropEnabled: false,
      }).find((t) => t.name === tool.name);
      if (!strict) throw new Error(tool.name);
      expect(z.toJSONSchema(strict.input, { io: 'input' }).properties?.[field]).toMatchObject({
        maximum: cap,
      });
      expect(strict.input.safeParse(args).success).toBe(true);
      expect(strict.input.safeParse({ ...args, [field]: cap }).success).toBe(true);
      for (const n of [cap + 1, 1_000_001, 1e20]) {
        const result = await runToolContract(strict, { ...args, [field]: n } as never);
        expect(result.structuredContent).toMatchObject({
          error: {
            data: {
              reason: 'invalid_arguments',
              issues: [{ code: 'too_big', maximum: cap, path: [field] }],
            },
          },
        });
        expect(result.content).toContainEqual(
          expect.objectContaining({ text: expect.stringContaining(field) }),
        );
      }
      if (field === 'preview') {
        expect(strict.input.safeParse({ ...args, row_limit: 2, preview: 0 }).success).toBe(true);
        const result = await runToolContract(strict, {
          ...args,
          row_limit: 2,
          preview: 3,
        } as never);
        expect(result.structuredContent).toMatchObject({
          error: {
            data: { reason: 'invalid_arguments', issues: [{ maximum: 2, path: ['preview'] }] },
          },
        });
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

/** Row paging: query applies any limit past its page cap as the cap, so it advertises no maximum. */
describe('ilostat_query_indicator and ilostat_compare_geographies paging inputs', () => {
  const QUERY = { dataset_ids: [UNE] };

  it('advertises the query limit as an integer of at least 1 with no maximum', () => {
    const schema = z.toJSONSchema(queryIndicatorTool.input, { io: 'input' }) as {
      properties: Record<string, Record<string, unknown>>;
    };
    expect(schema.properties.limit).toMatchObject({ type: 'integer', minimum: 1, default: 50 });
    expect(schema.properties.limit).not.toHaveProperty('maximum');
  });

  it.each([5_000, 5_001, 1e20])('accepts a query limit of %d', (limit) => {
    expect(queryIndicatorTool.input.safeParse({ ...QUERY, limit }).success).toBe(true);
  });

  it.each([
    { tool: queryIndicatorTool, args: QUERY, field: 'limit', value: 0, code: 'too_small' },
    { tool: queryIndicatorTool, args: QUERY, field: 'limit', value: 1.5, code: 'invalid_type' },
    { tool: queryIndicatorTool, args: QUERY, field: 'offset', value: -1, code: 'too_small' },
    { tool: queryIndicatorTool, args: QUERY, field: 'offset', value: 1.5, code: 'invalid_type' },
    { tool: compareGeographiesTool, args: COMPARE, field: 'limit', value: 0, code: 'too_small' },
    {
      tool: compareGeographiesTool,
      args: COMPARE,
      field: 'limit',
      value: 1.5,
      code: 'invalid_type',
    },
    { tool: compareGeographiesTool, args: COMPARE, field: 'offset', value: -1, code: 'too_small' },
    {
      tool: compareGeographiesTool,
      args: COMPARE,
      field: 'offset',
      value: 1.5,
      code: 'invalid_type',
    },
  ])(
    '$tool.name rejects $field $value as invalid arguments naming the field',
    async ({ tool, args, field, value, code }) => {
      const result = await runToolContract(tool as AnyTool, { ...args, [field]: value } as never);
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: {
          code: JsonRpcErrorCode.InvalidParams,
          data: { reason: 'invalid_arguments', issues: [{ code, path: [field] }] },
        },
      });
    },
  );
});
