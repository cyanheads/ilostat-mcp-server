/**
 * @fileoverview Tests for `ilostat_search_indicators` against the recorded catalog
 * served through `RplumberClient`'s fetch seam: the three-tier ranking, term
 * normalization, the stem fallback and its notice, sex words and the sex-filter notice,
 * age words and the age-band notice, browse mode, the per-dataset frequency and aggregates filters,
 * code filters (the measure filter included) validated against the catalog, facets
 * over the fully filtered match set, every zero-hit notice fragment, cursor paging
 * past the first page, a limit past the page cap applied as the cap, blank
 * form-client inputs, both consumption paths, and every declared error reason.
 * @module tests/tools/search-indicators.tool.test
 */

import { JsonRpcErrorCode, type McpError } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, getEnrichment, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { encodeCursor } from '@cyanheads/mcp-ts-core/utils';
import { afterEach, describe, expect, it } from 'vitest';
import { searchIndicatorsTool } from '@/mcp-server/tools/definitions/search-indicators.tool.js';
import { disposeIlostatServices } from '@/services/ilostat-services.js';
import {
  CATALOG_UNAVAILABLE_RECOVERY,
  INVALID_CURSOR_RECOVERY,
  isRplumber,
  loadCatalogFixture,
  loadFullCatalogFixture,
  tocRow,
  wireServices,
} from '../helpers/ilostat-upstream.js';
import { readMarkdown } from '../helpers/markdown-text.js';
import { guardNetwork } from '../helpers/network-guard.js';

guardNetwork();

afterEach(() => {
  disposeIlostatServices();
});

type Args = Parameters<typeof searchIndicatorsTool.input.parse>[0];
type Output = Awaited<ReturnType<typeof searchIndicatorsTool.handler>>;

async function search(args: Args) {
  const ctx = createMockContext({ errors: searchIndicatorsTool.errors });
  const result = await searchIndicatorsTool.handler(searchIndicatorsTool.input.parse(args), ctx);
  return { result, enrichment: getEnrichment(ctx) };
}

async function failure(args: Args): Promise<McpError> {
  const ctx = createMockContext({ errors: searchIndicatorsTool.errors });
  try {
    await searchIndicatorsTool.handler(searchIndicatorsTool.input.parse(args), ctx);
  } catch (error) {
    return error as McpError;
  }
  throw new Error('expected the handler to fail');
}

function render(result: Output): string {
  return (searchIndicatorsTool.format?.(result) ?? [])
    .map((block) => (block.type === 'text' ? block.text : ''))
    .join('\n');
}

type ContractResult = Awaited<ReturnType<typeof runToolContract>>;

/** The `content[]` text a format()-only client reads. */
function contentText(result: ContractResult): string {
  return result.content.map((block) => (block.type === 'text' ? block.text : '')).join('\n');
}

const nextCursorOf = (result: ContractResult) =>
  (result.structuredContent as { next_cursor?: string } | undefined)?.next_cursor;

const UNKNOWN_FILTER_RECOVERY =
  "Call ilostat_list_reference with topic databases, subjects, or classification_types to see the valid codes; a measure code is ilostat_describe_indicator's measure.code for any indicator of that measure.";

/** The notice a cursor starting past the last of `total` matches carries. */
const pastEndNotice = (total: number) =>
  `The cursor starts past the last result (${total} in all); a next_cursor continues only the query that returned it. Omit cursor to start from the first page.`;

const indicators = (result: Output) => result.hits.map((hit) => hit.indicator);
const scopes = (result: Output) => result.hits.map((hit) => hit.match_scope);

/** The ranked hits for "labour": three label matches, then five metadata matches. */
const LABOUR_RANKING = [
  'EAP_DWAP_SEX_AGE_RT',
  'LAP_2GDP_NOC_RT',
  'LAP_2LID_QTL_RT',
  'UNE_DEAP_SEX_AGE_RT',
  'UNE_2EAP_SEX_AGE_RT',
  'UNE_DEAP_SEX_EDU_RT',
  'SDG_0552_NOC_RT',
  'EMP_TEMP_SEX_INS_DSB_NB',
];

describe('ranking', () => {
  it('ranks label matches first, then metadata, each by reach (more areas) then code', async () => {
    wireServices();
    const { result } = await search({ query: 'labour', limit: 50 });
    expect(indicators(result)).toEqual(LABOUR_RANKING);
    expect(scopes(result)).toEqual([
      'label',
      'label',
      'label',
      'metadata',
      'metadata',
      'metadata',
      'metadata',
      'metadata',
    ]);
    expect(result.total).toBe(8);
  });

  it('orders a single tier by the widest dataset reach', async () => {
    wireServices();
    const { result } = await search({ query: 'unemployment rate' });
    expect(indicators(result)).toEqual([
      'UNE_DEAP_SEX_AGE_RT',
      'UNE_2EAP_SEX_AGE_RT',
      'UNE_DEAP_SEX_EDU_RT',
    ]);
    expect(scopes(result)).toEqual(['label', 'label', 'label']);
  });

  it('reaches into the definition text only as the third tier', async () => {
    wireServices();
    const { result } = await search({ query: 'women managerial' });
    expect(indicators(result)).toEqual(['SDG_0552_NOC_RT']);
    expect(result.hits[0]?.match_scope).toBe('definition');
  });

  it('matches codes and database codes in the metadata tier', async () => {
    wireServices();
    const byCode = await search({ query: 'LAP_2LID' });
    expect(indicators(byCode.result)).toEqual(['LAP_2LID_QTL_RT']);
    expect(byCode.result.hits[0]?.match_scope).toBe('metadata');
    const byDatabase = await search({ query: 'iloest' });
    expect(indicators(byDatabase.result)).toEqual([
      'POP_2POP_SEX_NB',
      'LAP_2GDP_NOC_RT',
      'LAP_2LID_QTL_RT',
      'UNE_2EAP_SEX_AGE_RT',
    ]);
  });
});

describe('term normalization', () => {
  it('keeps a successful area-like phrase intact even on a filtered miss', async () => {
    const fixture = loadCatalogFixture();
    fixture.dictionaries.ref_area?.push({ ref_area: 'ZZZ', 'ref_area.label': 'Unemployment Rate' });
    wireServices({ fixture });
    const { result, enrichment } = await search({ query: 'unemployment rate', database: 'ILOSDG' });
    expect(result.total).toBe(0);
    expect(enrichment.notice).toBe(
      '3 indicators match without the database filter — drop it or pick another value.',
    );
  });

  it('matches labor to labour', async () => {
    wireServices();
    expect(indicators((await search({ query: 'LABOR', limit: 50 })).result)).toEqual(
      LABOUR_RANKING,
    );
  });

  it('tolerates a trailing plural s, word prefixes, case, and accents', async () => {
    wireServices();
    const expected = ['UNE_DEAP_SEX_AGE_RT', 'UNE_2EAP_SEX_AGE_RT', 'UNE_DEAP_SEX_EDU_RT'];
    expect(indicators((await search({ query: 'Unemployment rates' })).result)).toEqual(expected);
    expect(indicators((await search({ query: 'unemp RAT' })).result)).toEqual(expected);
    expect(indicators((await search({ query: 'Unémployment' })).result)).toEqual(expected);
  });

  it('requires every term to match', async () => {
    wireServices();
    const { result } = await search({ query: 'unemployment astronauts' });
    expect(result.total).toBe(0);
  });
});

describe('reference-area and category searches', () => {
  function setup() {
    const fixture = loadCatalogFixture();
    fixture.dictionaries.ref_area?.push(
      { ref_area: 'ZAF', 'ref_area.label': 'South Africa' },
      { ref_area: 'VIR', 'ref_area.label': 'United States Virgin Islands' },
      { ref_area: 'X92', 'ref_area.label': 'European Union 27' },
      { ref_area: 'X04', 'ref_area.label': 'World: Upper-middle income' },
    );
    fixture.dictionaries.classif1?.push(
      { classif1: 'EDU_TEST_1', 'classif1.label': 'Education: Upper secondary' },
      { classif1: 'EDU_TEST_2', 'classif1.label': 'Education: Tertiary' },
      { classif1: 'IND_TEST_1', 'classif1.label': 'Industry: Agriculture, Professionals' },
      { classif1: 'INS_TEST_2', 'classif1.label': 'Sector: Agriculture' },
    );
    tocRow(fixture, 'LAP_2LID_QTL_RT_A')['indicator.label'] = 'United secondary';
    tocRow(fixture, 'LAP_2GDP_NOC_RT_A')['indicator.label'] = 'States';
    wireServices({ fixture });
  }

  it('keeps ranking, repeated terms and unique whole phrases distinct from ambiguous ones', async () => {
    setup();
    const baseline = await search({ query: 'unemployment rate' });
    const { result, enrichment } = await search({
      query: 'unemployment rate in Kenya Kenya in South Africa',
    });
    expect(result).toEqual(baseline.result);
    expect(enrichment.notice).toMatch(/KEN.*ZAF/);
    expect(String(enrichment.notice).match(/KEN/g)).toHaveLength(1);
    const ambiguous = await search({ query: 'unemployment rate in United States' });
    expect(ambiguous.result).toEqual(baseline.result);
    expect(ambiguous.enrichment.notice).toContain('filter: "united states"');
    expect((await search({ query: 'Kenya' })).result).toEqual((await search({})).result);
  });

  it('combines category, geography, sex and date with a filter on both surfaces', async () => {
    setup();
    for (const category of ['tertiary', 'upper secondary']) {
      const response = await runToolContract(searchIndicatorsTool, {
        query: `female ${category} unemployment in Kenya`,
        updated_since: '2026-09-24',
        frequency: 'A',
        subject: 'LUU',
      });
      expect(response.structuredContent).toMatchObject({
        hits: [{ indicator: 'UNE_DEAP_SEX_EDU_RT', match_scope: 'label' }],
        total: 1,
      });
      for (const part of ['KEN', 'EDU', 'ilostat_describe_indicator', 'SEX_F']) {
        expect(response.structuredContent).toMatchObject({ notice: expect.stringContaining(part) });
        expect(contentText(response)).toContain(part);
      }
    }
  });

  it('keeps category requirements across pages and ranks category-only results by reach', async () => {
    setup();
    const first = await search({ query: 'agriculture agriculture', limit: 1 });
    expect(indicators(first.result)).toEqual(['EMP_TEMP_SEX_IND_NB']);
    expect(scopes(first.result)).toEqual([undefined]);
    expect(first.result.total).toBe(2);
    expect(first.enrichment.notice).toMatch(/IND.*INS.*Showing 1 of 2/);
    const next = await search({ query: 'agriculture', cursor: first.result.next_cursor });
    expect(indicators(next.result)).toEqual(['EMP_TEMP_SEX_INS_DSB_NB']);
    expect(next.enrichment.notice).toMatch(/IND.*INS/);
    const both = await search({ query: 'agriculture professional' });
    expect(indicators(both.result)).toEqual(['EMP_TEMP_SEX_IND_NB']);
    expect((await search({ query: 'agriculture tertiary' })).result.total).toBe(0);
    const unknown = await search({ query: 'agricult 27 Kenya' });
    expect(unknown.result.total).toBe(0);
    expect(unknown.enrichment.notice).toMatch(/agricult.*27/);
  });
});

describe('updated_since', () => {
  it('keeps only surviving frequencies before counting and ranking, including the cutoff', async () => {
    wireServices();
    const result = await runToolContract(searchIndicatorsTool, {
      query: 'unemployment rate',
      updated_since: '2026-09-24',
    });
    expect(result.structuredContent).toMatchObject({
      total: 2,
      hits: [
        { datasets: [{ frequency: 'A' }, { frequency: 'Q' }] },
        { datasets: [{ frequency: 'A' }] },
      ],
      facets: {
        frequencies: [
          { code: 'A', count: 2 },
          { code: 'Q', count: 1 },
        ],
      },
    });
    expect(contentText(result)).toContain('UNE_DEAP_SEX_AGE_RT_Q');
    expect(contentText(result)).not.toContain('UNE_DEAP_SEX_AGE_RT_M');
    const future = await search({ updated_since: '2099-01-01', aggregates_only: true });
    expect(future.enrichment.notice).toContain(
      '6 indicators match without the updated_since filter',
    );
    expect((await search({ updated_since: '  ' })).result.total).toBe(10);
  });

  it.each(['2026-02-29', '2026-04-31', '2026-1-1', '2026-01-01T00:00:00Z'])(
    'rejects %s before loading the catalog',
    async (updated_since) => {
      const response = await runToolContract(searchIndicatorsTool, { updated_since });
      expect(response.structuredContent).toMatchObject({
        error: { data: { reason: 'invalid_arguments', issues: [{ path: ['updated_since'] }] } },
      });
      expect(contentText(response)).toContain('updated_since');
    },
  );
});

describe('derived word forms', () => {
  const MANAGERIALLY =
    'managerially matched no catalog word or word prefix, so it was matched by stem: managerial. Check the hits are about managerially; if those words mean something else, search a synonym instead.';
  const EMPLOYING =
    'employing matched no catalog word or word prefix, so it was matched by stem: employed, employment. Check the hits are about employing; if those words mean something else, search a synonym instead.';

  it('matches a term no catalog word starts with by its stem, and names it on both surfaces', async () => {
    wireServices();
    const result = await runToolContract(searchIndicatorsTool, { query: 'managerially' });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      hits: [{ indicator: 'SDG_0552_NOC_RT', match_scope: 'definition' }],
      total: 1,
      truncated: false,
      notice: MANAGERIALLY,
    });
    const text = contentText(result);
    expect(text).toContain('### SDG_0552_NOC_RT');
    expect(text).toContain(`> ${MANAGERIALLY}`);
  });

  it('reaches the disability indicators from disabled, on both surfaces', async () => {
    wireServices();
    const expected = indicators((await search({ query: 'disability', limit: 50 })).result);
    expect(expected).toContain('EMP_TEMP_SEX_INS_DSB_NB');
    const result = await runToolContract(searchIndicatorsTool, { query: 'disabled', limit: 50 });
    expect(result.isError).toBeFalsy();
    const output = result.structuredContent as Output & { notice?: string };
    expect(indicators(output)).toEqual(expected);
    expect(output.notice).toBe(
      'disabled matched no catalog word or word prefix, so it was matched by stem: disability. Check the hits are about disabled; if those words mean something else, search a synonym instead.',
    );
    expect(readMarkdown(contentText(result))).toContain(`> ${output.notice}`);
  });

  it('keeps the stem notice ahead of the paging guidance on a paged result', async () => {
    wireServices();
    const first = await runToolContract(searchIndicatorsTool, { query: 'employing', limit: 2 });
    const output = first.structuredContent as Output & { notice?: string; truncated?: boolean };
    expect(output.truncated).toBe(true);
    expect(output.notice).toBe(
      `${EMPLOYING} Showing 2 of ${output.total} matching indicators; pass next_cursor as cursor for the next page.`,
    );
    expect(contentText(first)).toContain(`> ${EMPLOYING} Showing 2 of`);
    const cursor = nextCursorOf(first);
    expect(cursor).toBeDefined();
    const second = await search({ query: 'employing', limit: 2, cursor: cursor ?? '' });
    expect(String(second.enrichment.notice).startsWith(EMPLOYING)).toBe(true);
  });

  it('puts the stem notice ahead of the zero-hit notice', async () => {
    wireServices();
    const { result, enrichment } = await search({ query: 'managerially astronaut' });
    expect(result.total).toBe(0);
    expect(enrichment.notice).toBe(
      `${MANAGERIALLY} No indicator matched every term. Use fewer or broader terms (for example "youth unemployment"), or browse subjects with ilostat_list_reference topic subjects and search by subject. Unmatched terms: astronaut.`,
    );
  });

  it('leaves a term that is a catalog word prefix on the word-prefix rule, with no notice', async () => {
    wireServices();
    const { result, enrichment } = await search({ query: 'unemployed' });
    expect(indicators(result)).toEqual([
      'UNE_DEAP_SEX_AGE_RT',
      'UNE_2EAP_SEX_AGE_RT',
      'UNE_DEAP_SEX_EDU_RT',
    ]);
    expect(enrichment.notice).toBeUndefined();
  });
});

describe('sex words', () => {
  const FEMALE =
    'female matched indicators broken down by sex; pass sex: ["SEX_F"] to ilostat_query_indicator for female values.';
  const MEN =
    'men matched indicators broken down by sex; pass sex: ["SEX_M"] to ilostat_query_indicator for male values.';
  const ZERO_HIT =
    'No indicator matched every term. Use fewer or broader terms (for example "youth unemployment"), or browse subjects with ilostat_list_reference topic subjects and search by subject. Unmatched terms: astronaut.';

  it('match the sex breakdown and name the sex filter on both surfaces', async () => {
    wireServices();
    const result = await runToolContract(searchIndicatorsTool, {
      query: 'female unemployment rate',
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      hits: [
        { indicator: 'UNE_DEAP_SEX_AGE_RT', match_scope: 'label', breakdowns: ['sex', 'age'] },
        { indicator: 'UNE_2EAP_SEX_AGE_RT', match_scope: 'label' },
        { indicator: 'UNE_DEAP_SEX_EDU_RT', match_scope: 'label' },
      ],
      total: 3,
      truncated: false,
      notice: FEMALE,
    });
    const text = readMarkdown(contentText(result));
    expect(text).toContain('**3 matching indicators**');
    expect(text).toContain(`> ${FEMALE}`);
    expect(text).toContain('Matched on: label');
  });

  it('rank by the other terms on both surfaces, page after page', async () => {
    wireServices({ fixture: loadFullCatalogFixture() });
    const whole = await search({ query: 'unemployment rate', limit: 20 });
    const first = await runToolContract(searchIndicatorsTool, {
      query: 'female unemployment rate',
      limit: 10,
    });
    const firstOutput = first.structuredContent as Output;
    expect(firstOutput.total).toBe(135);
    const cursor = nextCursorOf(first);
    expect(cursor).toBeDefined();
    const second = await runToolContract(searchIndicatorsTool, {
      query: 'female unemployment rate',
      limit: 10,
      cursor: cursor ?? '',
    });
    const secondOutput = second.structuredContent as Output;
    const paged = [...firstOutput.hits, ...secondOutput.hits];
    // Every one of the first 20 "unemployment rate" hits is broken down by sex, so the
    // sex word removes none of them and the two rankings agree hit for hit.
    expect(paged.map((hit) => [hit.indicator, hit.match_scope])).toEqual(
      whole.result.hits.map((hit) => [hit.indicator, hit.match_scope]),
    );
    expect(paged.every((hit) => hit.match_scope === 'label')).toBe(true);
    const oneLargerPage = await search({ query: 'female unemployment rate', limit: 20 });
    expect(paged).toEqual(oneLargerPage.result.hits);
    for (const [page, output] of [
      [first, firstOutput],
      [second, secondOutput],
    ] as const) {
      const text = readMarkdown(contentText(page));
      const headings = text
        .split('\n')
        .filter((line) => line.startsWith('### '))
        .map((line) => line.slice(4, line.indexOf(' — ')));
      expect(headings).toEqual(output.hits.map((hit) => hit.indicator));
      expect(text.match(/Matched on: label/g)).toHaveLength(10);
    }
    expect(readMarkdown(contentText(first))).toContain(
      '### UNE_DEAP_SEX_AGE_RT — Unemployment rate by sex and age (%)',
    );
  });

  it('keep the sex notice ahead of the paging guidance on every page', async () => {
    wireServices();
    const first = await runToolContract(searchIndicatorsTool, { query: 'men', limit: 2 });
    const output = first.structuredContent as Output & { notice?: string; truncated?: boolean };
    expect(output.truncated).toBe(true);
    expect(output.total).toBeGreaterThan(2);
    expect(output.notice).toBe(
      `${MEN} Showing 2 of ${output.total} matching indicators; pass next_cursor as cursor for the next page.`,
    );
    expect(readMarkdown(contentText(first))).toContain(`> ${MEN} Showing 2 of`);
    const cursor = nextCursorOf(first);
    expect(cursor).toBeDefined();
    const second = await search({ query: 'men', limit: 2, cursor: cursor ?? '' });
    expect(String(second.enrichment.notice).startsWith(`${MEN} `)).toBe(true);
  });

  it('compose with the page-cap clamp', async () => {
    wireServices();
    const { enrichment } = await search({ query: 'female unemployment rate', limit: 51 });
    expect(enrichment.notice).toBe(`limit 51 was applied as 50, the per-call page cap. ${FEMALE}`);
  });

  it('keep the sex notice beside the past-the-end notice on a cursor past the last match', async () => {
    wireServices();
    const result = await runToolContract(searchIndicatorsTool, {
      query: 'female unemployment rate',
      cursor: encodeCursor({ offset: 30, limit: 10 }),
    });
    expect(result.structuredContent).toMatchObject({
      hits: [],
      total: 3,
      shown: 0,
      notice: `${FEMALE} ${pastEndNotice(3)}`,
    });
    expect(readMarkdown(contentText(result))).toContain(`> ${FEMALE} ${pastEndNotice(3)}`);
  });

  it('leave a search that matches nothing with the zero-hit notice alone', async () => {
    wireServices();
    const { result, enrichment } = await search({ query: 'female astronaut' });
    expect(result.total).toBe(0);
    expect(enrichment.notice).toBe(ZERO_HIT);
  });

  it('narrow under the breakdown filter, and an unknown breakdown code still fails', async () => {
    wireServices();
    const { result } = await search({ query: 'female', breakdown: 'edu' });
    expect(indicators(result)).toEqual(['UNE_DEAP_SEX_EDU_RT']);
    const error = await failure({ query: 'female', breakdown: 'NOPE' });
    expect(error.data).toMatchObject({ reason: 'unknown_filter_code' });
  });
});

describe('age words', () => {
  const YOUTH =
    "youth matched indicators broken down by age; youth is the 15-24 band, coded once per age classification version, so take the dataset's AGE_* codes from ilostat_describe_indicator and pass one version's codes for that band as classif1 to ilostat_query_indicator.";
  const FEMALE =
    'female matched indicators broken down by sex; pass sex: ["SEX_F"] to ilostat_query_indicator for female values.';

  it('match the age breakdown and name the band on both surfaces', async () => {
    wireServices();
    const result = await runToolContract(searchIndicatorsTool, { query: 'youth unemployment' });
    expect(result.isError).toBeFalsy();
    // the unemployment rate by education is not broken down by age, and its text never says youth
    expect(result.structuredContent).toMatchObject({
      hits: [
        { indicator: 'UNE_DEAP_SEX_AGE_RT', match_scope: 'label', breakdowns: ['sex', 'age'] },
        { indicator: 'UNE_2EAP_SEX_AGE_RT', match_scope: 'label' },
      ],
      total: 2,
      truncated: false,
      notice: YOUTH,
    });
    const text = readMarkdown(contentText(result));
    expect(text).toContain('**2 matching indicators**');
    expect(text).toContain(`> ${YOUTH}`);
  });

  it('follow the sex sentence in query order, ahead of the paging guidance on every page', async () => {
    wireServices();
    const first = await runToolContract(searchIndicatorsTool, {
      query: 'female youth unemployment',
      limit: 1,
    });
    const output = first.structuredContent as Output & { notice?: string; truncated?: boolean };
    expect(output.truncated).toBe(true);
    expect(output.total).toBe(2);
    expect(output.notice).toBe(
      `${FEMALE} ${YOUTH} Showing 1 of 2 matching indicators; pass next_cursor as cursor for the next page.`,
    );
    expect(readMarkdown(contentText(first))).toContain(`> ${FEMALE} ${YOUTH} Showing 1 of 2`);
    const second = await search({
      query: 'female youth unemployment',
      limit: 1,
      cursor: nextCursorOf(first) ?? '',
    });
    expect(second.enrichment.notice).toBe(`${FEMALE} ${YOUTH}`);
  });

  it('reach the headline unemployment rate from youth unemployment on the whole catalog', async () => {
    wireServices({ fixture: loadFullCatalogFixture() });
    const result = await runToolContract(searchIndicatorsTool, {
      query: 'youth unemployment',
      limit: 2,
    });
    expect(result.structuredContent).toMatchObject({
      hits: [
        { indicator: 'UNE_TUNE_SEX_AGE_NB', match_scope: 'label' },
        { indicator: 'UNE_DEAP_SEX_AGE_RT', match_scope: 'label' },
      ],
      total: 120,
      notice: `${YOUTH} Showing 2 of 120 matching indicators; pass next_cursor as cursor for the next page.`,
    });
    const text = readMarkdown(contentText(result));
    expect(text).toContain('### UNE_DEAP_SEX_AGE_RT — Unemployment rate by sex and age (%)');
    expect(text).toContain(`> ${YOUTH} Showing 2 of 120`);
  });

  it('leave the band out when no hit is broken down by age', async () => {
    wireServices({ fixture: loadFullCatalogFixture() });
    // SDG 8.6.1, the youth NEET rate, is published by sex only
    const result = await runToolContract(searchIndicatorsTool, { query: 'youth 0861' });
    const output = result.structuredContent as Output & { notice?: string };
    expect(indicators(output)).toEqual(['SDG_0861_SEX_RT']);
    expect(output.notice).toBeUndefined();
    expect(contentText(result)).not.toContain('broken down by age');
  });
});

describe('browse mode', () => {
  it('without a query, lists every indicator by code with no match scope', async () => {
    wireServices();
    const { result, enrichment } = await search({});
    expect(indicators(result)).toEqual([
      'EAP_DWAP_SEX_AGE_RT',
      'EMP_TEMP_SEX_IND_NB',
      'EMP_TEMP_SEX_INS_DSB_NB',
      'LAP_2GDP_NOC_RT',
      'LAP_2LID_QTL_RT',
      'POP_2POP_SEX_NB',
      'SDG_0552_NOC_RT',
      'UNE_2EAP_SEX_AGE_RT',
      'UNE_DEAP_SEX_AGE_RT',
      'UNE_DEAP_SEX_EDU_RT',
    ]);
    expect(result.hits.every((hit) => hit.match_scope === undefined)).toBe(true);
    expect(enrichment).toEqual({ truncated: false, shown: 10, cap: 10 });
  });

  it('browses the same way on a query with no letter or digit, and says so', async () => {
    wireServices();
    const { result, enrichment } = await search({ query: '?!…', limit: 50 });
    expect(result.total).toBe(10);
    expect(enrichment.notice).toBe(
      'query held no searchable word (letters or digits), so indicators were browsed by filters alone.',
    );
  });

  it('keeps the no-searchable-word notice when the browse spans several pages', async () => {
    wireServices();
    const { enrichment } = await search({ query: '!!!', limit: 3 });
    expect(enrichment.truncated).toBe(true);
    expect(enrichment.notice).toBe(
      'query held no searchable word (letters or digits), so indicators were browsed by filters alone. Showing 3 of 10 matching indicators; pass next_cursor as cursor for the next page.',
    );
  });
});

describe('filters', () => {
  it('frequency narrows each hit to that frequency, dropping indicators with none', async () => {
    wireServices();
    const { result } = await search({ frequency: 'Q' });
    expect(indicators(result)).toEqual(['EMP_TEMP_SEX_INS_DSB_NB', 'UNE_DEAP_SEX_AGE_RT']);
    expect(result.hits.map((hit) => hit.datasets.map((dataset) => dataset.dataset_id))).toEqual([
      ['EMP_TEMP_SEX_INS_DSB_NB_Q'],
      ['UNE_DEAP_SEX_AGE_RT_Q'],
    ]);
    // the quarterly unemployment dataset has no aggregates, though the annual one does
    expect(result.hits[1]?.has_aggregates).toBe(false);
    expect(result.facets.frequencies).toEqual([{ code: 'Q', count: 2 }]);
  });

  it('aggregates_only keeps only datasets with aggregates, per dataset', async () => {
    wireServices();
    const { result } = await search({ aggregates_only: true });
    expect(indicators(result)).toEqual([
      'EAP_DWAP_SEX_AGE_RT',
      'LAP_2GDP_NOC_RT',
      'LAP_2LID_QTL_RT',
      'POP_2POP_SEX_NB',
      'UNE_2EAP_SEX_AGE_RT',
      'UNE_DEAP_SEX_AGE_RT',
    ]);
    const une = result.hits.find((hit) => hit.indicator === 'UNE_DEAP_SEX_AGE_RT');
    expect(une?.datasets.map((dataset) => dataset.dataset_id)).toEqual(['UNE_DEAP_SEX_AGE_RT_A']);
    expect(result.hits.every((hit) => hit.has_aggregates)).toBe(true);
  });

  it('reports has_aggregates over the listed datasets, and per dataset', async () => {
    wireServices();
    const { result } = await search({ query: 'unemployment rate sex age' });
    const une = result.hits.find((hit) => hit.indicator === 'UNE_DEAP_SEX_AGE_RT');
    expect(une?.has_aggregates).toBe(true);
    expect(une?.datasets.map((dataset) => [dataset.frequency, dataset.has_aggregates])).toEqual([
      ['A', true],
      ['Q', false],
      ['M', false],
    ]);
  });

  it.each([
    [{ database: 'ilosector' }, ['EMP_TEMP_SEX_IND_NB']],
    [{ database: 'LFS' }, ['EAP_DWAP_SEX_AGE_RT', 'UNE_DEAP_SEX_AGE_RT']],
    [{ subject: 'luu' }, ['UNE_2EAP_SEX_AGE_RT', 'UNE_DEAP_SEX_AGE_RT', 'UNE_DEAP_SEX_EDU_RT']],
    [{ breakdown: 'qtl' }, ['LAP_2LID_QTL_RT']],
    [{ breakdown: 'AGE' }, ['EAP_DWAP_SEX_AGE_RT', 'UNE_2EAP_SEX_AGE_RT', 'UNE_DEAP_SEX_AGE_RT']],
    [{ breakdown: 'INS', frequency: 'A' }, ['EMP_TEMP_SEX_INS_DSB_NB']],
  ] as const)('filters by %o, case-insensitively', async (filters, expected) => {
    wireServices();
    expect(indicators((await search(filters)).result)).toEqual(expected);
  });

  it('measure lists every indicator of that measure, case-insensitively, by code', async () => {
    wireServices();
    const { result } = await search({ measure: 'une_deap_rt' });
    expect(indicators(result)).toEqual(['UNE_DEAP_SEX_AGE_RT', 'UNE_DEAP_SEX_EDU_RT']);
    expect(result.facets.subjects).toEqual([
      { code: 'LUU', label: 'Unemployment and labour underutilization', count: 2 },
    ]);
  });

  it('measure combines with a query and the other filters', async () => {
    wireServices();
    expect(
      indicators((await search({ measure: 'UNE_DEAP_RT', query: 'education' })).result),
    ).toEqual(['UNE_DEAP_SEX_EDU_RT']);
    expect(indicators((await search({ measure: 'UNE_DEAP_RT', frequency: 'Q' })).result)).toEqual([
      'UNE_DEAP_SEX_AGE_RT',
    ]);
    expect((await search({ measure: 'UNE_DEAP_RT', database: 'ILOEST' })).result.total).toBe(0);
  });

  it('measure pages with next_cursor', async () => {
    wireServices();
    const first = await search({ measure: 'UNE_DEAP_RT', limit: 1 });
    expect(indicators(first.result)).toEqual(['UNE_DEAP_SEX_AGE_RT']);
    expect(first.enrichment).toMatchObject({ truncated: true, shown: 1, cap: 1 });
    const second = await search({
      measure: 'UNE_DEAP_RT',
      limit: 1,
      cursor: first.result.next_cursor ?? '',
    });
    expect(indicators(second.result)).toEqual(['UNE_DEAP_SEX_EDU_RT']);
    expect(second.result.next_cursor).toBeUndefined();
  });

  it.each(['subject', 'database'] as const)(
    'every code the %s description gives as an example is one the catalog carries',
    async (field) => {
      wireServices();
      const description = searchIndicatorsTool.input.shape[field].description ?? '';
      const examples =
        /e\.g\. ([^;]+);/
          .exec(description)?.[1]
          ?.replace(/\([^)]*\)/g, '')
          .match(/\b[A-Z0-9]{2,}\b/g) ?? [];
      expect(examples.length).toBeGreaterThan(0);
      for (const code of examples) {
        const { result } = await search(
          field === 'subject' ? { subject: code } : { database: code },
        );
        expect(result.total).toBeGreaterThan(0);
      }
    },
  );
});

describe('facets', () => {
  it('count indicators over every page of the fully filtered match set', async () => {
    wireServices();
    const { result } = await search({ query: 'labour', limit: 2 });
    expect(result.hits).toHaveLength(2);
    expect(result.facets).toEqual({
      databases: [
        { code: 'ILOEST', label: 'ILO Modelled Estimates (ILOEST)', count: 3 },
        { code: 'LFS', label: 'Labour Force Statistics (LFS)', count: 2 },
        { code: 'DLMI', label: 'Disability Labour Market Indicators (DLMI)', count: 1 },
        { code: 'EMI', label: 'Education and Mismatch Indicators (EMI)', count: 1 },
        { code: 'ILOSDG', label: 'SDG Labour Market Indicators (ILOSDG)', count: 1 },
      ],
      frequencies: [
        { code: 'A', count: 8 },
        { code: 'Q', count: 2 },
        { code: 'M', count: 1 },
      ],
      subjects: [
        { code: 'LUU', label: 'Unemployment and labour underutilization', count: 3 },
        { code: 'EAR', label: 'Earnings and income', count: 2 },
        { code: 'EMP', label: 'Employment', count: 2 },
        { code: 'EAP', label: 'Labour force', count: 1 },
      ],
    });
  });

  it('narrow with every filter', async () => {
    wireServices();
    const { result } = await search({ query: 'labour', subject: 'EAR' });
    expect(result.facets.subjects).toEqual([
      { code: 'EAR', label: 'Earnings and income', count: 2 },
    ]);
    expect(result.facets.databases).toEqual([
      { code: 'ILOEST', label: 'ILO Modelled Estimates (ILOEST)', count: 2 },
    ]);
  });
});

describe('zero hits', () => {
  it('returns the zero-hit shape when the terms match nothing even unfiltered', async () => {
    wireServices();
    const { result, enrichment } = await search({ query: 'astronaut' });
    expect(result).toMatchObject({
      hits: [],
      total: 0,
      facets: { databases: [], frequencies: [], subjects: [] },
    });
    expect(result.next_cursor).toBeUndefined();
    expect(enrichment).toEqual({
      truncated: false,
      shown: 0,
      cap: 10,
      notice:
        'No indicator matched every term. Use fewer or broader terms (for example "youth unemployment"), or browse subjects with ilostat_list_reference topic subjects and search by subject. Unmatched terms: astronaut.',
    });
  });

  it('names each filter whose removal alone would yield hits, with counts', async () => {
    wireServices();
    const plural = await search({ query: 'unemployment', database: 'ILOSDG' });
    expect(plural.enrichment.notice).toBe(
      '3 indicators match without the database filter — drop it or pick another value.',
    );
    const singular = await search({ query: 'managerial', database: 'LFS' });
    expect(singular.enrichment.notice).toBe(
      '1 indicator matches without the database filter — drop it or pick another value.',
    );
    const both = await search({ query: 'unemployment', frequency: 'M', database: 'EMI' });
    expect(both.enrichment.notice).toBe(
      '1 indicator matches without the frequency filter — drop it or pick another value. 1 indicator matches without the database filter — drop it or pick another value.',
    );
  });

  it('names the measure filter when dropping it alone would yield hits', async () => {
    wireServices();
    const { result, enrichment } = await search({ query: 'managerial', measure: 'UNE_DEAP_RT' });
    expect(result.total).toBe(0);
    expect(enrichment.notice).toBe(
      '1 indicator matches without the measure filter — drop it or pick another value.',
    );
  });

  it('says when aggregates_only removed every hit', async () => {
    wireServices();
    const { enrichment } = await search({ query: 'education', aggregates_only: true });
    expect(enrichment.notice).toBe(
      'None of these indicators carries regional aggregates; the ILO modelled estimates (database ILOEST) do.',
    );
  });

  it('falls back to general guidance when no single relaxation helps', async () => {
    wireServices();
    const { enrichment } = await search({
      query: 'unemployment',
      database: 'ILOSDG',
      subject: 'EAR',
    });
    expect(enrichment.notice).toBe(
      'No indicator matches these terms and filters together; drop filters one at a time to widen the search.',
    );
  });
});

describe('paging', () => {
  it('walks every page with next_cursor in ranked order', async () => {
    wireServices();
    const seen: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const { result, enrichment } = await search({
        query: 'labour',
        limit: 3,
        ...(cursor ? { cursor } : {}),
      });
      pages += 1;
      seen.push(...indicators(result));
      expect(result.total).toBe(8);
      expect(result.facets.frequencies[0]).toEqual({ code: 'A', count: 8 });
      cursor = result.next_cursor;
      if (cursor) {
        expect(enrichment).toEqual({
          truncated: true,
          shown: 3,
          cap: 3,
          notice:
            'Showing 3 of 8 matching indicators; pass next_cursor as cursor for the next page.',
        });
      } else {
        expect(enrichment).toEqual({ truncated: false, shown: 2, cap: 3 });
      }
    } while (cursor);
    expect(pages).toBe(3);
    expect(seen).toEqual(LABOUR_RANKING);
  });

  it.each([8, 30])(
    'returns an empty page with the total and says so for offset %i, past the last match',
    async (offset) => {
      wireServices();
      const { result, enrichment } = await search({
        query: 'labour',
        limit: 3,
        cursor: encodeCursor({ offset, limit: 3 }),
      });
      expect(result.hits).toEqual([]);
      expect(result.total).toBe(8);
      expect(result.next_cursor).toBeUndefined();
      expect(enrichment).toEqual({
        truncated: false,
        shown: 0,
        cap: 3,
        notice: pastEndNotice(8),
      });
    },
  );

  it('adds no past-the-end notice to a last page that starts on the last match', async () => {
    wireServices();
    const { result, enrichment } = await search({
      query: 'labour',
      limit: 3,
      cursor: encodeCursor({ offset: 7, limit: 3 }),
    });
    expect(indicators(result)).toEqual(['EMP_TEMP_SEX_INS_DSB_NB']);
    expect(enrichment).toEqual({ truncated: false, shown: 1, cap: 3 });
  });

  it('gives a cursor on a search that matches nothing the zero-hit notice alone', async () => {
    wireServices();
    const { result, enrichment } = await search({
      query: 'astronaut',
      cursor: encodeCursor({ offset: 30, limit: 10 }),
    });
    expect(result.total).toBe(0);
    expect(enrichment.notice).toBe(
      'No indicator matched every term. Use fewer or broader terms (for example "youth unemployment"), or browse subjects with ilostat_list_reference topic subjects and search by subject. Unmatched terms: astronaut.',
    );
  });

  it('rejects a cursor it did not issue as invalid_cursor, with this tool’s recovery', async () => {
    wireServices();
    const error = await failure({ query: 'labour', cursor: 'eyJub3QiOiJhIGN1cnNvciJ9' });
    expect(error.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(error.data).toMatchObject({
      reason: 'invalid_cursor',
      recovery: { hint: INVALID_CURSOR_RECOVERY },
    });
  });

  it('rejects a bad cursor before waiting on the catalog, so an outage never masks it', async () => {
    const { http } = wireServices({
      routes: [
        {
          match: (request) => isRplumber(request, '/metadata/dic'),
          respond: () => new Response('unavailable', { status: 503 }),
        },
      ],
    });
    const error = await failure({ query: 'labour', cursor: 'not-a-cursor' });
    expect(error.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(error.data).toMatchObject({ reason: 'invalid_cursor' });
    const result = await runToolContract(searchIndicatorsTool, {
      query: 'labour',
      cursor: 'not-a-cursor',
    });
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.InvalidParams, data: { reason: 'invalid_cursor' } },
    });
    expect(contentText(result)).toContain(`Recovery: ${INVALID_CURSOR_RECOVERY}`);
    expect(http.calls).toHaveLength(0);
  });
});

describe('limit past the page cap', () => {
  const CLAMP = 'limit 100 was applied as 50, the per-call page cap.';

  it('applies limit 100 as 50, keeps next_cursor, and names both values on both surfaces', async () => {
    wireServices({ fixture: loadFullCatalogFixture() });
    const result = await runToolContract(searchIndicatorsTool, {
      query: 'unemployment',
      limit: 100,
    });
    expect(result.isError).toBeFalsy();
    const output = result.structuredContent as Output & { notice?: string };
    expect(output.hits).toHaveLength(50);
    expect(output.total).toBeGreaterThan(50);
    expect(output.next_cursor).toBeDefined();
    expect(result.structuredContent).toMatchObject({ truncated: true, shown: 50, cap: 50 });
    expect(output.notice).toBe(
      `${CLAMP} Showing 50 of ${output.total} matching indicators; pass next_cursor as cursor for the next page.`,
    );
    expect(contentText(result)).toContain(`> ${CLAMP} Showing 50 of`);

    // Both pages are the ones limit 50 returns: the cursor continues at hit 51, skipping none.
    const atCap = await search({ query: 'unemployment', limit: 50 });
    const atCapSecond = await search({
      query: 'unemployment',
      limit: 50,
      cursor: atCap.result.next_cursor ?? '',
    });
    expect(output.hits.map((hit) => hit.indicator)).toEqual(indicators(atCap.result));
    const second = await search({
      query: 'unemployment',
      limit: 100,
      cursor: output.next_cursor ?? '',
    });
    expect(second.result.hits).toHaveLength(Math.min(50, output.total - 50));
    expect(indicators(second.result)).toEqual(indicators(atCapSecond.result));
  });

  it('composes the clamp with the stem notice and the zero-hit notice', async () => {
    wireServices();
    const stemmed = await search({ query: 'managerially', limit: 51 });
    expect(stemmed.enrichment.notice).toBe(
      'limit 51 was applied as 50, the per-call page cap. managerially matched no catalog word or word prefix, so it was matched by stem: managerial. Check the hits are about managerially; if those words mean something else, search a synonym instead.',
    );
    const none = await search({ query: 'astronaut', limit: 1000 });
    expect(none.enrichment).toEqual({
      truncated: false,
      shown: 0,
      cap: 50,
      notice:
        'limit 1000 was applied as 50, the per-call page cap. No indicator matched every term. Use fewer or broader terms (for example "youth unemployment"), or browse subjects with ilostat_list_reference topic subjects and search by subject. Unmatched terms: astronaut.',
    });
  });

  it('leaves a limit within the cap unchanged, with no notice', async () => {
    wireServices();
    const { enrichment } = await search({ limit: 50 });
    expect(enrichment).toEqual({ truncated: false, shown: 10, cap: 50 });
  });

  it('repairs a numeric string limit, then applies the cap', async () => {
    wireServices();
    const result = await runToolContract(searchIndicatorsTool, { limit: '60' } as never);
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      cap: 50,
      notice: 'limit 60 was applied as 50, the per-call page cap.',
    });
  });

  it('clamps above the old ceiling on both surfaces', async () => {
    wireServices();
    const result = await runToolContract(searchIndicatorsTool, { limit: 1001 });
    const notice = 'limit 1001 was applied as 50, the per-call page cap.';
    expect(result.structuredContent).toMatchObject({ cap: 50, notice });
    expect(contentText(result)).toContain(notice);
  });

  it.each([
    ['0', 0],
    ['-1', -1],
    ['10.5', 10.5],
    ['"abc"', 'abc'],
    ['true', true],
  ])('still rejects limit %s as invalid arguments naming the field', async (_label, limit) => {
    const result = await runToolContract(searchIndicatorsTool, { limit } as never);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.InvalidParams, data: { reason: 'invalid_arguments' } },
    });
    expect(contentText(result)).toContain('limit');
  });
});

describe('output', () => {
  it('maps every hit and dataset field, ISO timestamps included', async () => {
    wireServices();
    const { result } = await search({ query: 'unemployment rate sex age' });
    const une = result.hits.find((hit) => hit.indicator === 'UNE_DEAP_SEX_AGE_RT');
    expect(une).toEqual({
      indicator: 'UNE_DEAP_SEX_AGE_RT',
      label: 'Unemployment rate by sex and age (%)',
      subject: { code: 'LUU', label: 'Unemployment and labour underutilization' },
      database: { code: 'LFS', label: 'Labour Force Statistics (LFS)' },
      classification: 'SEX_AGE',
      breakdowns: ['sex', 'age'],
      has_aggregates: true,
      match_scope: 'label',
      datasets: [
        {
          dataset_id: 'UNE_DEAP_SEX_AGE_RT_A',
          frequency: 'A',
          data_start: 1947,
          data_end: 2027,
          n_ref_area: 312,
          n_records: 322228,
          last_update: '2026-09-24T07:10:19',
          has_aggregates: true,
        },
        expect.objectContaining({ dataset_id: 'UNE_DEAP_SEX_AGE_RT_Q', has_aggregates: false }),
        expect.objectContaining({ dataset_id: 'UNE_DEAP_SEX_AGE_RT_M', has_aggregates: false }),
      ],
    });
  });

  it('leaves classification absent and breakdowns empty for an indicator without breakdowns', async () => {
    wireServices();
    const { result } = await search({ query: 'managerial' });
    const [sdg] = result.hits;
    expect(sdg?.breakdowns).toEqual([]);
    expect(sdg && 'classification' in sdg).toBe(false);
  });
});

describe('form-client inputs', () => {
  it('reads blank optional strings as unset and browses', async () => {
    wireServices();
    const { result, enrichment } = await search({
      query: '',
      frequency: '' as never,
      database: '  ',
      subject: '',
      breakdown: '',
      measure: ' ',
      cursor: '',
    });
    expect(result.total).toBe(10);
    expect(enrichment).toEqual({ truncated: false, shown: 10, cap: 10 });
  });

  it('rejects malformed constrained inputs', () => {
    expect(() => searchIndicatorsTool.input.parse({ frequency: 'annual' })).toThrow();
    expect(() => searchIndicatorsTool.input.parse({ frequency: 'q' })).toThrow();
    expect(() => searchIndicatorsTool.input.parse({ limit: 0 })).toThrow();
    expect(searchIndicatorsTool.input.parse({ limit: 1001 }).limit).toBe(1001);
    expect(searchIndicatorsTool.input.parse({ limit: 1000 }).limit).toBe(1000);
    expect(() => searchIndicatorsTool.input.parse({ aggregates_only: 'yes' })).toThrow();
    expect(searchIndicatorsTool.input.parse({})).toEqual({ aggregates_only: false, limit: 10 });
  });
});

describe('errors', () => {
  it('logs the reasons a caller’s input causes at notice, the catalog outage at error', () => {
    const severities = Object.fromEntries(
      (searchIndicatorsTool.errors ?? []).map((entry: { reason: string; severity?: string }) => [
        entry.reason,
        entry.severity ?? 'error',
      ]),
    );
    expect(severities).toEqual({
      unknown_filter_code: 'notice',
      invalid_cursor: 'notice',
      catalog_unavailable: 'error',
    });
  });

  it('unknown_filter_code names every filter code the catalog lacks, flattened', async () => {
    const { http } = wireServices();
    const error = await failure({
      database: 'no\npe',
      subject: 'XYZ',
      breakdown: 'foo',
      measure: 'eap_2wap_rt',
    });
    expect(error.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(error.data).toMatchObject({
      reason: 'unknown_filter_code',
      recovery: { hint: UNKNOWN_FILTER_RECOVERY },
    });
    expect(error.message).toBe(
      'Not an ILOSTAT code: database NO PE, subject XYZ, breakdown FOO, measure EAP_2WAP_RT.',
    );
    expect(http.calls).toHaveLength(16);
  });

  it('unknown_filter_code for a measure alone, on both surfaces, naming describe as the source', async () => {
    wireServices();
    const result = await runToolContract(searchIndicatorsTool, { measure: 'NOT_A_MEASURE' });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.ValidationError,
        data: { reason: 'unknown_filter_code', recovery: { hint: UNKNOWN_FILTER_RECOVERY } },
      },
    });
    const text = contentText(result);
    expect(text).toContain('Not an ILOSTAT code: measure NOT_A_MEASURE.');
    expect(text).toContain("ilostat_describe_indicator's measure.code");
  });

  it('catalog_unavailable: the catalog could not be loaded', async () => {
    wireServices({
      routes: [
        {
          match: (request) => isRplumber(request, '/metadata/dic'),
          respond: () => new Response('unavailable', { status: 503 }),
        },
      ],
    });
    const error = await failure({ query: 'unemployment' });
    expect(error.code).toBe(JsonRpcErrorCode.ServiceUnavailable);
    expect(error.data).toMatchObject({
      reason: 'catalog_unavailable',
      retryable: true,
      recovery: { hint: CATALOG_UNAVAILABLE_RECOVERY },
    });
  });
});

describe('format()', () => {
  it('renders each hit, its datasets, the facets, and the cursor', async () => {
    wireServices();
    const { result } = await search({ query: 'labour', limit: 4 });
    const text = render(result);
    expect(text).toContain('**8 matching indicators** · catalog as of 2026-09-26T12:00:00.000Z');
    expect(text).toContain('### UNE_DEAP_SEX_AGE_RT — Unemployment rate by sex and age (%)');
    expect(text).toContain(
      'Database: Labour Force Statistics (LFS) · Subject: Unemployment and labour underutilization (LUU) · Breakdowns: sex, age (SEX_AGE) · Has aggregates: true · Matched on: metadata',
    );
    expect(result.hits.find((hit) => hit.indicator === 'UNE_DEAP_SEX_AGE_RT')?.database).toEqual({
      code: 'LFS',
      label: 'Labour Force Statistics (LFS)',
    });
    expect(text).toContain(
      '- UNE_DEAP_SEX_AGE_RT_A · annual · 1947–2027 · 312 areas · 322,228 records · updated 2026-09-24T07:10:19 · has aggregates: true',
    );
    expect(text).toContain('- UNE_DEAP_SEX_AGE_RT_Q · quarterly · 1948–2026 · 122 areas');
    expect(text).toContain('- UNE_DEAP_SEX_AGE_RT_M · monthly · 1948–2026 · 86 areas');
    // a database label already ending with its code renders alone, as on the Database line
    expect(text).toContain(
      '- Databases: ILO Modelled Estimates (ILOEST): 3, Labour Force Statistics (LFS): 2',
    );
    expect(text).toContain('- Frequencies: A: 8, Q: 2, M: 1');
    expect(text).toContain('- Subjects: Unemployment and labour underutilization (LUU): 3');
    expect(text).toContain(`**next_cursor:** ${result.next_cursor}`);
  });

  it('appends the database code to a database label that does not end with it, on both surfaces', async () => {
    const fixture = loadCatalogFixture();
    tocRow(fixture, 'SDG_0552_NOC_RT_A')['database.label'] = 'SDG Labour Market Indicators';
    wireServices({ fixture });
    const result = await runToolContract(searchIndicatorsTool, { query: 'managerial' });
    expect(result.isError).toBeFalsy();
    expect((result.structuredContent as Output).hits[0]?.database).toEqual({
      code: 'ILOSDG',
      label: 'SDG Labour Market Indicators',
    });
    expect(contentText(result)).toContain('Database: SDG Labour Market Indicators (ILOSDG) · ');
    expect((result.structuredContent as Output).facets.databases).toEqual([
      { code: 'ILOSDG', label: 'SDG Labour Market Indicators', count: 1 },
    ]);
    expect(contentText(result)).toContain('- Databases: SDG Labour Market Indicators (ILOSDG): 1');
  });

  it('renders "none" for empty breakdowns and empty facets', async () => {
    wireServices();
    expect(render((await search({ query: 'managerial' })).result)).toContain('Breakdowns: none ·');
    const empty = render((await search({ query: 'astronaut' })).result);
    expect(empty).toContain('**0 matching indicators**');
    expect(empty).toContain('- Databases: none');
    expect(empty).toContain('- Frequencies: none');
    expect(empty).toContain('- Subjects: none');
  });

  it('flattens CR/LF in ILO-published labels; structuredContent keeps them verbatim', async () => {
    const fixture = loadCatalogFixture();
    tocRow(fixture, 'SDG_0552_NOC_RT_A')['indicator.label'] = 'Women in management\n# injected';
    wireServices({ fixture });
    const { result } = await search({ query: 'managerial' });
    expect(result.hits[0]?.label).toBe('Women in management\n# injected');
    const text = render(result);
    expect(text).toContain('### SDG_0552_NOC_RT — Women in management # injected');
    expect(text.split('\n').some((line) => line.startsWith('# injected'))).toBe(false);
  });

  it('flattens CR/LF in the ToC update time and says 1 area for one area; structuredContent keeps both verbatim', async () => {
    const fixture = loadCatalogFixture();
    const row = tocRow(fixture, 'SDG_0552_NOC_RT_A');
    row['last.update'] = '24/09/2026\n## update';
    row['n.ref_area'] = 1;
    wireServices({ fixture });
    const { result } = await search({ query: 'managerial' });
    expect(result.hits[0]?.datasets[0]).toMatchObject({
      dataset_id: 'SDG_0552_NOC_RT_A',
      n_ref_area: 1,
      last_update: '24/09/2026\n## update',
    });
    const lines = render(result).split('\n');
    const datasetLine = lines.find((line) => line.startsWith('- SDG_0552_NOC_RT_A · '));
    expect(datasetLine).toContain(' · 1 area · ');
    expect(datasetLine).toContain(' · updated 24/09/2026 ## update · ');
    expect(lines.some((line) => line.startsWith('## update'))).toBe(false);
  });

  it('flattens every line terminator in upstream codes on content[]; structuredContent keeps them verbatim', async () => {
    const fixture = loadCatalogFixture();
    const row = tocRow(fixture, 'SDG_0552_NOC_RT_A');
    row.indicator = 'SDG_0552_NOC_RT\u2028## injected indicator';
    row.id = 'SDG_0552_NOC_RT_A\n## injected id';
    row.database = 'ILOSDG\u2029## injected database';
    row.subject = 'SDG\u0085## injected subject';
    row.classification = 'NOC\r\n## injected classification';
    row.freq = 'A\n## injected frequency';
    row['indicator.label'] = 'Women in management';
    wireServices({ fixture });
    const result = await runToolContract(searchIndicatorsTool, { query: 'women management' });
    expect(result.isError).toBeFalsy();
    const output = result.structuredContent as Output;
    expect(output.hits[0]).toMatchObject({
      indicator: 'SDG_0552_NOC_RT\u2028## injected indicator',
      database: { code: 'ILOSDG\u2029## injected database' },
      subject: { code: 'SDG\u0085## injected subject' },
      classification: 'NOC\r\n## injected classification',
      datasets: [
        { dataset_id: 'SDG_0552_NOC_RT_A\n## injected id', frequency: 'A\n## injected frequency' },
      ],
    });
    const text = contentText(result);
    expect(text).not.toMatch(/[\u0085\u2028\u2029]/);
    const lines = text.split(/\r\n|[\r\n]/);
    expect(
      lines.some((line) => line.startsWith('### SDG_0552_NOC_RT ## injected indicator — ')),
    ).toBe(true);
    expect(lines.filter((line) => line.startsWith('## injected'))).toEqual([]);
  });

  it.each(['constructor', '__proto__'])(
    'renders a ToC frequency %s as the code, never a prototype member',
    async (frequency) => {
      const fixture = loadCatalogFixture();
      tocRow(fixture, 'SDG_0552_NOC_RT_A').freq = frequency;
      wireServices({ fixture });
      const result = await runToolContract(searchIndicatorsTool, { query: 'managerial' });
      expect(result.isError).toBeFalsy();
      expect((result.structuredContent as Output).hits[0]?.datasets[0]).toMatchObject({
        dataset_id: 'SDG_0552_NOC_RT_A',
        frequency,
      });
      const text = contentText(result);
      expect(text).not.toMatch(/function|\[object Object\]/);
      expect(text).toContain(`- SDG_0552_NOC_RT_A · ${frequency} · `);
      expect(text).toContain(`- Frequencies: ${frequency}: 1`);
    },
  );
});

describe('contract envelope (runToolContract)', () => {
  it('zero-hit page: validates the enrichment and carries the notice on both surfaces', async () => {
    wireServices();
    const result = await runToolContract(searchIndicatorsTool, { query: 'astronaut' });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      hits: [],
      total: 0,
      facets: { databases: [], frequencies: [], subjects: [] },
      truncated: false,
      shown: 0,
      cap: 10,
      notice: expect.stringContaining('No indicator matched every term.'),
    });
    const text = contentText(result);
    expect(text).toContain('**0 matching indicators**');
    expect(text).toContain('> No indicator matched every term.');
  });

  it('under-cap partial page: every hit, truncated false, no cursor', async () => {
    wireServices();
    const result = await runToolContract(searchIndicatorsTool, { query: 'unemployment rate' });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      total: 3,
      truncated: false,
      shown: 3,
      cap: 10,
    });
    expect(result.structuredContent).not.toHaveProperty('next_cursor');
    const text = contentText(result);
    expect(text).toContain('### UNE_2EAP_SEX_AGE_RT');
  });

  it('capped page, then the last partial page through its cursor', async () => {
    wireServices();
    const first = await runToolContract(searchIndicatorsTool, { query: 'labour', limit: 5 });
    expect(first.structuredContent).toMatchObject({ truncated: true, shown: 5, cap: 5, total: 8 });
    const cursor = nextCursorOf(first);
    expect(cursor).toBeDefined();
    expect(contentText(first)).toContain(
      '> Showing 5 of 8 matching indicators; pass next_cursor as cursor for the next page.',
    );
    const last = await runToolContract(searchIndicatorsTool, {
      query: 'labour',
      limit: 5,
      ...(cursor ? { cursor } : {}),
    });
    expect(last.isError).toBeFalsy();
    expect(last.structuredContent).toMatchObject({ truncated: false, shown: 3, cap: 5, total: 8 });
  });

  it('a cursor past the last match: empty page, total kept, notice on both surfaces', async () => {
    wireServices();
    const result = await runToolContract(searchIndicatorsTool, {
      query: 'labour',
      limit: 3,
      cursor: encodeCursor({ offset: 30, limit: 3 }),
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      hits: [],
      total: 8,
      truncated: false,
      shown: 0,
      cap: 3,
      notice: pastEndNotice(8),
    });
    expect(result.structuredContent).not.toHaveProperty('next_cursor');
    const text = contentText(result);
    expect(text).toContain('**8 matching indicators**');
    expect(text).toContain(`> ${pastEndNotice(8)}`);
  });

  it('a paged browse on a query with no searchable word carries both notices on both surfaces', async () => {
    wireServices();
    const result = await runToolContract(searchIndicatorsTool, { query: '!!!', limit: 3 });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      truncated: true,
      shown: 3,
      cap: 3,
      total: 10,
      notice:
        'query held no searchable word (letters or digits), so indicators were browsed by filters alone. Showing 3 of 10 matching indicators; pass next_cursor as cursor for the next page.',
    });
    expect(nextCursorOf(result)).toBeDefined();
    expect(contentText(result)).toContain(
      '> query held no searchable word (letters or digits), so indicators were browsed by filters alone. Showing 3 of 10 matching indicators; pass next_cursor as cursor for the next page.',
    );
  });

  it('declared failures reach both surfaces with their reason and recovery', async () => {
    wireServices();
    const result = await runToolContract(searchIndicatorsTool, { database: 'NOPE' });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.ValidationError, data: { reason: 'unknown_filter_code' } },
    });
    const text = contentText(result);
    expect(text).toContain('Not an ILOSTAT code: database NOPE.');
    expect(text).toContain('Recovery: Call ilostat_list_reference with topic databases');
  });

  it('rejects arguments the schema refuses as InvalidParams', async () => {
    wireServices();
    const result = await runToolContract(searchIndicatorsTool, { limit: 0.5 });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.InvalidParams },
    });
  });
});
