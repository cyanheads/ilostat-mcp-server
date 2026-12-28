/**
 * @fileoverview Tests for `ilostat_compare_geographies` against the recorded
 * catalog and `UNE_DEAP_SEX_AGE_RT_A` CSV (rplumber fetch seam, filtered by the
 * upstream emulator) and dataset dictionaries: latest mode keeping a
 * reported value newer than the cutoff while skipping projections, the request it
 * sends (`timefrom`, never `timeto`), period mode with both periods in one `time`
 * value, change over N years, ties, value and change sorts, every missing reason, the
 * comparability flags and notices, the default slice from metadata, `invalid_slice`
 * in both variants, `structure_unavailable` and the unit and area-list notices
 * of a partial metadata failure, staging and paging by limit and offset, every declared error
 * reason, and both consumption paths (`structuredContent` and `content[]`).
 * @module tests/tools/compare-geographies.tool.test
 */

import type { DataCanvas } from '@cyanheads/mcp-ts-core/canvas';
import { JsonRpcErrorCode, type McpError } from '@cyanheads/mcp-ts-core/errors';
import {
  createMockContext,
  type FetchMockRoute,
  getEnrichment,
  runToolContract,
} from '@cyanheads/mcp-ts-core/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { compareGeographiesTool } from '@/mcp-server/tools/definitions/compare-geographies.tool.js';
import { disposeIlostatServices } from '@/services/ilostat-services.js';
import type { FetchFn } from '@/services/upstream/upstream-http.js';
import {
  CATALOG_UNAVAILABLE_RECOVERY,
  callUrls,
  csvResponse,
  FAST_TIMEOUTS,
  filterIndicatorCsv,
  fixtureText,
  INDICATOR_CSV,
  indicatorDataRoute,
  isIndicatorData,
  isRplumber,
  isStructureRequest,
  memoryCanvas,
  observationCatalogFixture,
  RPLUMBER_ORIGIN,
  retiredDatasetResponse,
  structureRoute,
  tocRow,
  tooManyRequests,
  upstreamParams,
  type WireOptions,
  wireServices,
  youthSeriesCatalogFixture,
} from '../helpers/ilostat-upstream.js';
import { guardNetwork } from '../helpers/network-guard.js';

guardNetwork();

const canvases: DataCanvas[] = [];

afterEach(async () => {
  disposeIlostatServices();
  for (const canvas of canvases.splice(0)) await canvas.shutdown(createMockContext());
});

type Args = Parameters<typeof compareGeographiesTool.input.parse>[0];
type Output = Awaited<ReturnType<typeof compareGeographiesTool.handler>>;
type ContractResult = Awaited<ReturnType<typeof runToolContract>>;

const UNE = 'UNE_DEAP_SEX_AGE_RT_A';
const ATTRIBUTION =
  'Source: ILOSTAT, International Labour Organization (CC BY 4.0) — https://ilostat.ilo.org';
const UPSTREAM_BUSY_RECOVERY =
  'The ILOSTAT API is throttling this server; wait the retry-after interval in the error data, then call again with the same arguments.';
const INVALID_SLICE_RECOVERY =
  'Pass sex, classif1, and classif2 only for breakdowns the dataset has, with explicit codes where it has no total; ilostat_describe_indicator lists them.';
const STRUCTURE_UNAVAILABLE_RECOVERY =
  "The dataset's total codes are unavailable. Pass an explicit classif1 and classif2 code for each breakdown the dataset has — ilostat_list_reference topic classifications lists them.";
const UNE_COVERAGE_NOTICE = `The area list of ${UNE} is unavailable, so no missing area is marked not_covered.`;
/** UNE_DEAP_SEX_AGE_RT_A's unit, independent of the dataset's code lists. */
const UNE_UNIT_FROM_TOC = {
  measure: 'PT',
  measure_label: '%',
  type: 'RT',
  type_label: 'Rate',
  multiplier: 0,
  multiplier_label: 'units',
};

const CSV_HEADER =
  '"ref_area","source","indicator","sex","classif1","time","obs_value","obs_status"';

/** Two areas tied at 5 and one below, all in 2024. */
const TIES_CSV = [
  `﻿${CSV_HEADER}`,
  '"USA","BA:453","UNE_DEAP_SEX_AGE_RT","SEX_T","AGE_YTHADULT_YGE15","2024",5,',
  '"KEN","BA:7008","UNE_DEAP_SEX_AGE_RT","SEX_T","AGE_YTHADULT_YGE15","2024",5,',
  '"X01","XA:8405","UNE_DEAP_SEX_AGE_RT","SEX_T","AGE_YTHADULT_YGE15","2024",4.5,',
  '',
].join('\n');

const UNE_META = {
  dataset_id: UNE,
  label: 'Unemployment rate by sex and age (%)',
  frequency: 'A',
  database: { code: 'LFS', label: 'Labour Force Statistics (LFS)' },
  last_update: '2026-09-24T07:10:19',
  has_aggregates: true,
  projection_after_year: 2024,
  projection_rule: 'catalog_edition',
  edition: 'Nov. 2025',
  unit: UNE_UNIT_FROM_TOC,
};

const KEN_2021 = {
  ref_area: 'KEN',
  label: 'Kenya',
  kind: 'country',
  value: 5.585,
  period: '2021',
  basis: 'reported',
  source: 'BX:3465',
  source_label: 'HS - Continuous household survey',
  notes: ['R1:3513'],
};
const X01_2024 = {
  ref_area: 'X01',
  label: 'World',
  kind: 'aggregate',
  value: 4.883,
  period: '2024',
  basis: 'modelled_estimate',
  source: 'XA:8405',
  source_label: 'ILO - Modelled Estimates',
  notes: [],
};
const USA_2025 = {
  ref_area: 'USA',
  label: 'United States of America',
  kind: 'country',
  value: 4.282,
  period: '2025',
  basis: 'reported',
  source: 'BA:453',
  source_label: 'LFS - Current Population Survey',
  obs_status: 'B',
  notes: ['I11:264', 'R1:3513', 'R1:2803', 'T2:85'],
};
const USA_2025_LEGEND = {
  obs_status: { B: 'Break in series' },
  notes: {
    'I11:264': 'Break in series: Methodology revised',
    'R1:3513': 'Repository: ILO-STATISTICS - Micro data processing',
    'R1:2803':
      'Repository: Annual estimates for 2025 are 11-month averages that exclude October. Data for October 2025 were not collected due to the federal government shutdown',
    'T2:85': 'Age coverage - minimum age: 16 years old',
  },
};

/** A USA 15+ change base: BA:453 like the current value, reported, with its two notes. */
const USA_BASE = {
  from_source: 'BA:453',
  from_source_label: 'LFS - Current Population Survey',
  from_basis: 'reported',
  from_notes: ['R1:3513', 'T2:85'],
  source_changed: false,
  basis_changed: false,
};
/** An X01 15+ change base through 2024: the same modelled-estimates source, modelled. */
const X01_BASE = {
  from_source: 'XA:8405',
  from_source_label: 'ILO - Modelled Estimates',
  from_basis: 'modelled_estimate',
  from_notes: [],
  source_changed: false,
};

/** The recorded catalog with the extras and the recorded UNE_DEAP CSV behind the emulator; extra routes win. */
function wire(options: WireOptions = {}) {
  return wireServices({
    ...options,
    fixture: options.fixture ?? observationCatalogFixture(),
    routes: [...(options.routes ?? []), indicatorDataRoute(fixtureText(INDICATOR_CSV.uneDeap))],
  });
}

/** The youth-series catalog with the recorded `csv` behind the emulator. */
function wireYouth(csv: string = INDICATOR_CSV.youthBreaks, options: WireOptions = {}) {
  return wireServices({
    ...options,
    fixture: youthSeriesCatalogFixture(),
    routes: [...(options.routes ?? []), indicatorDataRoute(fixtureText(csv))],
  });
}

const YOUTH = 'AGE_YTHADULT_Y15-24';

function dataRoute(respond: () => Response | Promise<Response>): FetchMockRoute {
  return { method: 'GET', match: (request) => isIndicatorData(request), respond };
}

/** All dataset metadata requests fail. */
const STRUCTURE_DOWN = structureRoute(UNE, () => Promise.reject(new TypeError('fetch failed')));

function canvasOn(): DataCanvas {
  const canvas = memoryCanvas();
  canvases.push(canvas);
  return canvas;
}

function newContext() {
  return createMockContext({ errors: compareGeographiesTool.errors });
}

async function compare(args: Args, ctx = newContext()) {
  const result = await compareGeographiesTool.handler(
    compareGeographiesTool.input.parse(args),
    ctx,
  );
  return { result, enrichment: getEnrichment(ctx) };
}

async function failure(args: Args): Promise<McpError> {
  try {
    await compareGeographiesTool.handler(compareGeographiesTool.input.parse(args), newContext());
  } catch (error) {
    return error as McpError;
  }
  throw new Error('expected the handler to fail');
}

function render(result: Output): string {
  return (compareGeographiesTool.format?.(result) ?? [])
    .map((block) => (block.type === 'text' ? block.text : ''))
    .join('\n');
}

function contentText(result: ContractResult): string {
  return result.content.map((block) => (block.type === 'text' ? block.text : '')).join('\n');
}

const dataUrls = (wired: ReturnType<typeof wire>) => callUrls(wired.http, isIndicatorData);

/** The one `/data/indicator` request a call sent, as its query parameters, read as upstream reads them. */
function sentParams(wired: ReturnType<typeof wire>): Record<string, string> {
  const urls = dataUrls(wired);
  expect(urls).toHaveLength(1);
  return Object.fromEntries(urls[0] ? upstreamParams(urls[0]) : []);
}

const areasOf = (result: Output) => result.rows.map((row) => row.ref_area);

describe('latest mode', () => {
  it("keeps a reported value newer than the cutoff, skips projections, and flags what isn't comparable", async () => {
    const wired = wire();
    const { result, enrichment } = await compare({
      dataset_id: UNE,
      ref_areas: ['USA', 'X01', 'KEN', 'JOR', 'ABW'],
    });
    expect(result).toEqual({
      dataset: UNE_META,
      slice: { sex: 'SEX_T', classif1: 'AGE_YTHADULT_YGE15', defaulted: ['sex', 'classif1'] },
      mode: 'latest',
      window_from: 2016,
      include_projections: false,
      rows: [
        { rank: 1, ...KEN_2021 },
        // X01 2025–2027 are projections past the 2024 cutoff, so 2024 is its latest
        X01_2024,
        // USA 2025 is reported: the cutoff bounds modelled rows only
        { rank: 2, ...USA_2025 },
      ],
      legend: USA_2025_LEGEND,
      missing: [
        { ref_area: 'JOR', label: 'Jordan', reason: 'not_covered' },
        { ref_area: 'ABW', label: 'Aruba', reason: 'no_value_in_window' },
      ],
      comparability: {
        periods: ['2025', '2024', '2021'],
        mixed_periods: true,
        basis_counts: { reported: 2, modelled_estimate: 1, projection: 0 },
        distinct_sources: 3,
      },
      attribution: ATTRIBUTION,
    });
    expect(enrichment).toEqual({
      applied_filters: {
        dataset_id: UNE,
        ref_areas: ['USA', 'X01', 'KEN', 'JOR', 'ABW'],
        ref_area_count: 5,
        sex: 'SEX_T',
        classif1: 'AGE_YTHADULT_YGE15',
        time_from: 2016,
        best_source: 'upstream default (yes)',
      },
      truncated: false,
      shown: 3,
      cap: 50,
      notice:
        'Values span 3 periods, 2021 to 2025; pass period for a like-for-like comparison. 1 value is an ILO modelled estimate and 2 are reported; they are not directly comparable. 2 areas have no value; see missing.',
    });
    // timefrom = current year (2026) − lookback (10); the cutoff is never sent as timeto
    expect(sentParams(wired)).toEqual({
      id: UNE,
      ref_area: 'USA+X01+KEN+JOR+ABW',
      sex: 'SEX_T',
      classif1: 'AGE_YTHADULT_YGE15',
      timefrom: '2016',
      type: 'code',
      format: '.csv',
    });
  });

  it('lets a projection be the latest value only with include_projections', async () => {
    wire();
    const { result } = await compare({
      dataset_id: UNE,
      ref_areas: ['X01'],
      include_projections: true,
    });
    expect(result.include_projections).toBe(true);
    expect(result.rows).toEqual([
      { rank: 1, ...X01_2024, value: 4.842, period: '2027', basis: 'projection' },
    ]);
    expect(result.comparability.basis_counts).toEqual({
      reported: 0,
      modelled_estimate: 0,
      projection: 1,
    });
  });

  it('bounds the window by lookback_years: an area whose only recent rows are projections has no value', async () => {
    const wired = wire();
    const { result } = await compare({
      dataset_id: UNE,
      ref_areas: ['USA', 'KEN', 'X01'],
      lookback_years: 1,
    });
    expect(sentParams(wired).timefrom).toBe('2025');
    expect(areasOf(result)).toEqual(['USA']);
    expect(result.missing).toEqual([
      { ref_area: 'KEN', label: 'Kenya', reason: 'no_value_in_window' },
      { ref_area: 'X01', label: 'World', reason: 'no_value_in_window' },
    ]);
    expect(result.window_from).toBe(2025);
  });

  it('keeps the lookback_years bound when change_years widens timefrom: older rows are change bases only', async () => {
    const wired = wire();
    const { result } = await compare({
      dataset_id: UNE,
      ref_areas: ['USA', 'KEN', 'X01'],
      lookback_years: 1,
      change_years: 1,
    });
    // timefrom reaches back one more year for the change base; a latest value still needs 2025+
    expect(sentParams(wired).timefrom).toBe('2024');
    expect(result.window_from).toBe(2024);
    expect(result.rows).toEqual([
      {
        rank: 1,
        ...USA_2025,
        // USA 2025 carries status B, so the change from 2024 crosses a break
        change: {
          from_period: '2024',
          from_value: 4.022,
          delta: 0.26,
          ...USA_BASE,
          break_in_series: true,
        },
      },
    ]);
    // X01's 2024 modelled value is inside timefrom but outside lookback_years
    expect(result.missing).toEqual([
      { ref_area: 'KEN', label: 'Kenya', reason: 'no_value_in_window' },
      { ref_area: 'X01', label: 'World', reason: 'no_value_in_window' },
    ]);
    const text = render(result);
    expect(text).toContain(
      '| 1 | USA — United States of America (country) | 4.282 | 2025 | reported |',
    );
    expect(text).not.toContain('X01 — World (aggregate)');
    expect(text).toContain('- X01 — World: no_value_in_window');
  });

  it('adds change over change_years from the same period earlier, delta rounded, widening timefrom', async () => {
    const wired = wire();
    const { result } = await compare({
      dataset_id: UNE,
      ref_areas: ['USA', 'X01', 'KEN'],
      change_years: 1,
    });
    expect(sentParams(wired).timefrom).toBe('2015');
    expect(result.window_from).toBe(2015);
    expect(result.change_years).toBe(1);
    const byArea = Object.fromEntries(result.rows.map((row) => [row.ref_area, row.change]));
    expect(byArea).toEqual({
      // 4.282 − 4.022 and 4.883 − 4.896 carry binary noise before rounding
      USA: {
        from_period: '2024',
        from_value: 4.022,
        delta: 0.26,
        ...USA_BASE,
        break_in_series: true,
      },
      X01: {
        from_period: '2023',
        from_value: 4.896,
        delta: -0.013,
        ...X01_BASE,
        basis_changed: false,
        break_in_series: false,
      },
      // KEN has no 2020 value, so no change
      KEN: undefined,
    });
  });

  it('compares an explicit slice, with nothing defaulted', async () => {
    const wired = wire();
    const { result } = await compare({
      dataset_id: UNE,
      ref_areas: ['USA'],
      sex: 'f',
      classif1: 'age_ythadult_y15-24',
    });
    expect(result.slice).toEqual({
      sex: 'SEX_F',
      classif1: 'AGE_YTHADULT_Y15-24',
      defaulted: [],
    });
    expect(sentParams(wired)).toMatchObject({ sex: 'SEX_F', classif1: 'AGE_YTHADULT_Y15-24' });
    expect(result.rows).toEqual([
      {
        ...USA_2025,
        rank: 1,
        value: 9.002,
        notes: ['C6:1058', 'I11:264', 'R1:3513', 'R1:2803', 'T2:85'],
      },
    ]);
    expect(result.legend.notes['C6:1058']).toBe('Nonstandard age group: Excluding age 15');
  });

  it('expands an area group to its members, leaving the group aggregate out unless listed', async () => {
    const wired = wire();
    const { result, enrichment } = await compare({ dataset_id: UNE, area_group: 'X06' });
    expect(sentParams(wired).ref_area).toBe('KEN');
    expect(areasOf(result)).toEqual(['KEN']);
    expect(enrichment.applied_filters).toMatchObject({
      area_group: { code: 'X06', label: 'Africa', member_count: 1 },
      ref_area_count: 1,
    });
    expect(enrichment.applied_filters).not.toHaveProperty('ref_areas');
    disposeIlostatServices();

    const listed = wire();
    const withAggregate = await compare({
      dataset_id: UNE,
      area_group: 'ILO_GEO_X06',
      ref_areas: ['X06'],
    });
    expect(sentParams(listed).ref_area).toBe('X06+KEN');
    expect(withAggregate.result.missing).toEqual([
      { ref_area: 'X06', label: 'Africa', reason: 'no_value_in_window' },
    ]);
  });

  it('expands area_group X01 to every country, the World aggregate left out, on both surfaces', async () => {
    const wired = wire();
    const result = await runToolContract(compareGeographiesTool, {
      dataset_id: UNE,
      area_group: 'x01',
    });
    expect(result.isError).toBeFalsy();
    expect(sentParams(wired).ref_area).toBe('ABW+JOR+KEN+USA');
    const structured = result.structuredContent as Output & Record<string, unknown>;
    expect(structured.applied_filters).toMatchObject({
      area_group: { code: 'X01', label: 'World', member_count: 4 },
      ref_area_count: 4,
    });
    expect(structured.rows.map((row) => row.ref_area).sort()).toEqual(['KEN', 'USA']);
    expect(structured.missing.map((entry) => entry.ref_area).sort()).toEqual(['ABW', 'JOR']);
    expect(contentText(result)).toContain(
      `**Applied filters:** dataset ${UNE} · area_group X01 (World, 4 countries) · 4 areas`,
    );
  });

  it('reads blank form-client values as unset and applies the defaults', async () => {
    const wired = wire();
    const { result } = await compare({
      dataset_id: ' une_deap_sex_age_rt_a ',
      ref_areas: ['', ' usa '],
      area_group: '  ',
      sex: '',
      classif1: '',
      classif2: ' ',
      period: '',
      change_years: '',
      sort: '',
    });
    expect(result).toMatchObject({
      mode: 'latest',
      window_from: 2016,
      include_projections: false,
      slice: { sex: 'SEX_T', classif1: 'AGE_YTHADULT_YGE15', defaulted: ['sex', 'classif1'] },
    });
    expect(result).not.toHaveProperty('change_years');
    expect(Object.keys(sentParams(wired)).sort()).toEqual(
      ['classif1', 'format', 'id', 'ref_area', 'sex', 'timefrom', 'type'].sort(),
    );
  });
});

describe('period mode', () => {
  it('without change_years sends the one period as time, with no timefrom or timeto', async () => {
    const wired = wire();
    const { result, enrichment } = await compare({
      dataset_id: UNE,
      ref_areas: ['USA', 'X01'],
      period: 2025,
    });
    const sent = sentParams(wired);
    expect(sent.time).toBe('2025');
    expect(sent).not.toHaveProperty('timefrom');
    expect(sent).not.toHaveProperty('timeto');
    expect(enrichment.applied_filters).toMatchObject({ time: ['2025'] });
    expect(enrichment.applied_filters).not.toHaveProperty('time_from');
    expect(enrichment.applied_filters).not.toHaveProperty('time_to');
    expect(result.rows.map((row) => [row.ref_area, row.change])).toEqual([
      ['X01', undefined],
      ['USA', undefined],
    ]);
  });

  it('sends the years from the change base to the period as timefrom and timeto, in one request with no time', async () => {
    const wired = wire();
    const { result, enrichment } = await compare({
      dataset_id: UNE,
      ref_areas: ['USA', 'X01', 'KEN'],
      period: 2025,
      change_years: 2,
    });
    const sent = sentParams(wired);
    expect(sent).toMatchObject({ timefrom: '2023', timeto: '2025' });
    expect(sent).not.toHaveProperty('time');
    expect(result).toMatchObject({ mode: 'period', period: '2025', change_years: 2 });
    expect(result).not.toHaveProperty('window_from');
    expect(result.rows).toEqual([
      // period mode takes the value at the period, a projection included
      {
        ...X01_2024,
        value: 4.869,
        period: '2025',
        basis: 'projection',
        change: {
          from_period: '2023',
          from_value: 4.896,
          delta: -0.027,
          ...X01_BASE,
          basis_changed: true,
          break_in_series: false,
        },
      },
      {
        rank: 1,
        ...USA_2025,
        change: {
          from_period: '2023',
          from_value: 3.638,
          delta: 0.644,
          ...USA_BASE,
          break_in_series: true,
        },
      },
    ]);
    expect(result.missing).toEqual([
      { ref_area: 'KEN', label: 'Kenya', reason: 'no_value_for_period' },
    ]);
    // comparability still describes the current values: one projection, one reported
    expect(result.comparability).toEqual({
      periods: ['2025'],
      mixed_periods: false,
      basis_counts: { reported: 1, modelled_estimate: 0, projection: 1 },
      distinct_sources: 2,
    });
    expect(enrichment.applied_filters).toMatchObject({ time_from: 2023, time_to: 2025 });
    expect(enrichment.applied_filters).not.toHaveProperty('time');
    expect(enrichment.notice).toBe(
      "1 value is an ILO modelled estimate and 1 is reported; they are not directly comparable. 2 of 2 changes are not like-for-like (source changed 0, basis changed 1, break in series 1); each row's change says which. 1 area has no value; see missing.",
    );
  });

  it('joins the areas with a literal + on the wire and carries the change on both surfaces', async () => {
    const wired = wire();
    const result = await runToolContract(compareGeographiesTool, {
      dataset_id: UNE,
      ref_areas: ['USA', 'X01'],
      period: 2025,
      change_years: 2,
    });
    expect(result.isError).toBeFalsy();
    const search = dataUrls(wired)[0]?.search ?? '';
    expect(search).toMatch(/[?&]timefrom=2023&timeto=2025(&|$)/);
    expect(search).toMatch(/[?&]ref_area=USA\+X01&/);
    const structured = result.structuredContent as Output & Record<string, unknown>;
    expect(
      structured.rows.map((row) => [row.ref_area, row.change?.from_value, row.change?.delta]),
    ).toEqual([
      ['X01', 4.896, -0.027],
      ['USA', 3.638, 0.644],
    ]);
    const text = contentText(result);
    for (const fragment of [
      '| -0.027 since 2023 (4.896; XA:8405 — ILO - Modelled Estimates; modelled_estimate) — basis changed |',
      '| 0.644 since 2023 (3.638; BA:453 — LFS - Current Population Survey; reported; notes R1:3513, T2:85) — break in series |',
      '· time_from 2023 · time_to 2025 ·',
    ]) {
      expect(text).toContain(fragment);
    }
  });

  it('normalizes a period and fails invalid_period on a frequency mismatch', async () => {
    const wired = wire();
    const error = await failure({ dataset_id: UNE, ref_areas: ['USA'], period: '2024-q2' });
    expect(error.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(error.data).toMatchObject({
      reason: 'invalid_period',
      period: '2024Q2',
      frequency: 'A',
      recovery: {
        hint: "Use YYYY, YYYYQn, or YYYYMmm matching the dataset frequency for period, or omit it to compare each area's latest value.",
      },
    });
    expect(error.message).toBe(`period 2024Q2 does not match ${UNE}, whose frequency is A.`);
    expect(dataUrls(wired)).toHaveLength(0);
  });
});

describe('change provenance and breaks', () => {
  it("keeps the baseline's source across a source change, flags it on both surfaces, and counts it in the notice", async () => {
    const wired = wireYouth();
    const result = await runToolContract(compareGeographiesTool, {
      dataset_id: UNE,
      ref_areas: ['UGA'],
      classif1: YOUTH,
      period: '2024',
      change_years: 3,
    });
    expect(result.isError).toBeFalsy();
    const structured = result.structuredContent as Output & Record<string, unknown>;
    // The 2024 census value against the 2021 LFS value; no row lies between them
    expect(structured.rows).toEqual([
      {
        rank: 1,
        ref_area: 'UGA',
        label: 'Uganda',
        kind: 'country',
        value: 11.128,
        period: '2024',
        basis: 'reported',
        source: 'AA:1745',
        source_label: 'PC - Population Census',
        notes: ['R1:3513'],
        change: {
          from_period: '2021',
          from_value: 5.154,
          delta: 5.974,
          from_source: 'BA:13047',
          from_source_label: 'LFS - National Labour Force Survey',
          from_basis: 'reported',
          from_notes: ['R1:3513'],
          source_changed: true,
          basis_changed: false,
          break_in_series: false,
        },
      },
    ]);
    expect(structured.rows[0]?.change).not.toHaveProperty('from_obs_status');
    expect(structured.comparability).toMatchObject({
      distinct_sources: 1,
      basis_counts: { reported: 1, modelled_estimate: 0, projection: 0 },
    });
    const notice =
      "1 of 1 change is not like-for-like (source changed 1, basis changed 0, break in series 0); each row's change says which.";
    expect(structured.notice).toBe(notice);
    expect(structured.applied_filters).toMatchObject({ time_from: 2021, time_to: 2024 });
    expect(structured.applied_filters).not.toHaveProperty('time');
    expect(sentParams(wired)).toMatchObject({ timefrom: '2021', timeto: '2024' });
    const text = contentText(result);
    expect(text).toContain(
      '| 5.974 since 2021 (5.154; BA:13047 — LFS - National Labour Force Survey; reported; notes R1:3513) — source changed |',
    );
    expect(text).toContain(notice);
    expect(text).toContain('· time_from 2021 · time_to 2024 ·');
  });

  it('flags a break the source marks between the endpoints, which the two-period request never fetched', async () => {
    const wired = wireYouth();
    const { result, enrichment } = await compare({
      dataset_id: UNE,
      ref_areas: ['ARE'],
      classif1: YOUTH,
      period: '2019',
      change_years: 3,
    });
    // ARE's BA:716 marks a methodology break (B, I11:264) in 2017; neither 2016 nor 2019 carries it
    expect(result.rows[0]?.change).toEqual({
      from_period: '2016',
      from_value: 6.042,
      delta: 1.539,
      from_source: 'BA:716',
      from_source_label: 'LFS - Labour Force Survey',
      from_basis: 'reported',
      from_notes: [],
      source_changed: false,
      basis_changed: false,
      break_in_series: true,
    });
    expect(enrichment.applied_filters).toMatchObject({ time_from: 2016, time_to: 2019 });
    expect(enrichment.applied_filters).not.toHaveProperty('time');
    expect(sentParams(wired)).toMatchObject({ timefrom: '2016', timeto: '2019' });
    expect(enrichment.notice).toBe(
      "1 of 1 change is not like-for-like (source changed 0, basis changed 0, break in series 1); each row's change says which.",
    );
  });

  it("does not count a break marked on the baseline alone, and the legend decodes the baseline's codes", async () => {
    wireYouth();
    const result = await runToolContract(compareGeographiesTool, {
      dataset_id: UNE,
      ref_areas: ['ARE'],
      classif1: YOUTH,
      period: '2020',
      change_years: 3,
    });
    expect(result.isError).toBeFalsy();
    const structured = result.structuredContent as Output & Record<string, unknown>;
    expect(structured.rows[0]).toMatchObject({ notes: ['R1:3513'] });
    expect(structured.rows[0]).not.toHaveProperty('obs_status');
    expect(structured.rows[0]?.change).toMatchObject({
      from_period: '2017',
      from_obs_status: 'B',
      from_notes: ['I11:264', 'R1:3513'],
      break_in_series: false,
    });
    // B and I11:264 appear on the baseline only
    expect(structured.legend).toEqual({
      obs_status: { B: 'Break in series' },
      notes: {
        'R1:3513': 'Repository: ILO-STATISTICS - Micro data processing',
        'I11:264': 'Break in series: Methodology revised',
      },
    });
    expect(structured).not.toHaveProperty('notice');
    const lines = contentText(result).split('\n');
    expect(lines.find((line) => line.startsWith('| 1 | ARE'))).toContain(
      '| 6.312 since 2017 (7.668; BA:716 — LFS - Labour Force Survey; reported; status B; notes I11:264, R1:3513) — same source and basis, no break in series |',
    );
    expect(lines).toContain('- B — Break in series');
    expect(lines).toContain('- I11:264 — Break in series: Methodology revised');
  });

  it('flags a basis change: a modelled baseline against a projection', async () => {
    wireYouth(INDICATOR_CSV.une2eapUga);
    const { result, enrichment } = await compare({
      dataset_id: 'UNE_2EAP_SEX_AGE_RT_A',
      ref_areas: ['UGA', 'X01'],
      classif1: YOUTH,
      period: '2026',
      change_years: 3,
    });
    expect(result.rows.map((row) => [row.ref_area, row.basis, row.change])).toEqual([
      [
        'X01',
        'projection',
        {
          from_period: '2023',
          from_value: 12.272,
          delta: 0.032,
          ...X01_BASE,
          basis_changed: true,
          break_in_series: false,
        },
      ],
      [
        'UGA',
        'projection',
        {
          from_period: '2023',
          from_value: 4.208,
          delta: -0.021,
          from_source: 'XA:2168',
          from_source_label: 'ILO - Modelled Estimates',
          from_basis: 'modelled_estimate',
          from_notes: [],
          source_changed: false,
          basis_changed: true,
          break_in_series: false,
        },
      ],
    ]);
    expect(result.comparability.basis_counts).toEqual({
      reported: 0,
      modelled_estimate: 0,
      projection: 2,
    });
    expect(enrichment.notice).toContain(
      "2 of 2 changes are not like-for-like (source changed 0, basis changed 2, break in series 0); each row's change says which.",
    );
  });

  it('on a monthly dataset reads whole years, picks the exact months, and scans only after the base month up to the period', async () => {
    const header =
      '"ref_area","source","indicator","sex","classif1","time","obs_value","obs_status","note_classif","note_indicator","note_source"';
    const row = (area: string, time: string, value: number, marked = false) =>
      `"${area}","BA:453","UNE_DEAP_SEX_AGE_RT","SEX_T","AGE_YTHADULT_YGE15","${time}",${value},${marked ? '"B",,"I11:264",' : ',,,'}`;
    const csv = [
      `﻿${header}`,
      // USA: breaks before the base month and after the period month only
      row('USA', '2024M09', 4.4, true),
      row('USA', '2024M06', 4.1),
      row('USA', '2023M06', 3.6),
      row('USA', '2023M03', 3.5, true),
      // KEN: a break inside the span
      row('KEN', '2024M06', 5.0),
      row('KEN', '2023M07', 5.4, true),
      row('KEN', '2023M06', 5.5),
      '',
    ].join('\n');
    const wired = wire({ routes: [indicatorDataRoute(csv)] });
    const { result, enrichment } = await compare({
      dataset_id: 'UNE_DEAP_SEX_AGE_RT_M',
      ref_areas: ['USA', 'KEN'],
      period: '2024-06',
      change_years: 1,
    });
    expect(sentParams(wired)).toMatchObject({ timefrom: '2023', timeto: '2024' });
    expect(sentParams(wired)).not.toHaveProperty('time');
    expect(enrichment.applied_filters).toMatchObject({ time_from: 2023, time_to: 2024 });
    expect(
      result.rows.map((row) => [
        row.ref_area,
        row.period,
        row.value,
        row.change?.from_period,
        row.change?.break_in_series,
      ]),
    ).toEqual([
      ['KEN', '2024M06', 5.0, '2023M06', true],
      ['USA', '2024M06', 4.1, '2023M06', false],
    ]);
    expect(result.comparability.periods).toEqual(['2024M06']);
  });

  it('falls back to the two periods with a notice when the years between are too many to read, still one comparison', async () => {
    // maxRows 1 caps the body at 1 KiB: the 2016–2025 range of ARE and UGA runs past it, the two periods do not
    const wired = wireYouth(INDICATOR_CSV.youthBreaks, { observations: { maxRows: 1 } });
    const { result, enrichment } = await compare({
      dataset_id: UNE,
      ref_areas: ['ARE', 'UGA'],
      classif1: YOUTH,
      period: '2025',
      change_years: 9,
    });
    const urls = dataUrls(wired).map((url) => Object.fromEntries(upstreamParams(url)));
    expect(urls).toHaveLength(2);
    expect(urls[0]).toMatchObject({ timefrom: '2016', timeto: '2025' });
    expect(urls[1]).toMatchObject({ time: '2025+2016' });
    expect(urls[1]).not.toHaveProperty('timefrom');
    expect(enrichment.applied_filters).toMatchObject({ time: ['2025', '2016'] });
    expect(enrichment.applied_filters).not.toHaveProperty('time_from');
    // The 2017 break lies between the endpoints, so the endpoint read cannot see it: unknown, not false
    expect(result.rows.map((row) => [row.ref_area, row.change?.break_in_series])).toEqual([
      ['ARE', null],
    ]);
    // The recorded structure's area list stops at the fixture's original areas
    expect(result.missing).toEqual([{ ref_area: 'UGA', label: 'Uganda', reason: 'not_covered' }]);
    expect(enrichment.notice).toContain(
      "The periods from 2016 to 2025 were too many to read within this call's size and time limits, so only 2016 and 2025 were read: break_in_series is true where the current value marks a break and null elsewhere, since a break between them is unknown. Narrow ref_areas or area_group, or lower change_years, to check the periods between.",
    );
  });

  it('sends a repeat or later page of a fallen-back comparison straight to the two periods, with no range request', async () => {
    const wired = wireYouth(INDICATOR_CSV.youthBreaks, { observations: { maxRows: 1 } });
    const args = {
      dataset_id: UNE,
      ref_areas: ['ARE', 'UGA'],
      classif1: YOUTH,
      period: '2025',
      change_years: 9,
    };
    const first = await compare(args);
    const isRange = (url: URL) => upstreamParams(url).has('timefrom');
    expect(dataUrls(wired).map(isRange)).toEqual([true, false]);

    // the two-period rows were cached on the first call, so neither call below sends a request
    const repeat = await compare(args);
    const later = await compare({ ...args, offset: 1 });
    expect(dataUrls(wired).map(isRange)).toEqual([true, false]);
    expect(repeat.result).toEqual(first.result);
    expect(repeat.enrichment.notice).toBe(first.enrichment.notice);
    expect(later.enrichment.applied_filters).toMatchObject({ time: ['2025', '2016'] });
    expect(later.result.missing).toEqual(first.result.missing);
  });

  it('renders an unread span as unknown in the change cell, never as no break', async () => {
    wireYouth(INDICATOR_CSV.youthBreaks, { observations: { maxRows: 1 } });
    const result = await runToolContract(compareGeographiesTool, {
      dataset_id: UNE,
      ref_areas: ['ARE', 'UGA'],
      classif1: YOUTH,
      period: '2025',
      change_years: 9,
    });
    expect(result.isError).toBeFalsy();
    const structured = result.structuredContent as Output;
    expect(structured.rows[0]?.change?.break_in_series).toBeNull();
    const text = contentText(result);
    expect(text).toContain(
      '| -1.106 since 2016 (6.042; BA:716 — LFS - Labour Force Survey; reported) — breaks between the periods not read |',
    );
    expect(text).not.toContain('no break in series');
  });

  describe('time budget', () => {
    const YOUTH_CSV = fixtureText(INDICATOR_CSV.youthBreaks);
    const ARE_2019 = {
      dataset_id: UNE,
      ref_areas: ['ARE'],
      classif1: YOUTH,
      period: '2019',
      change_years: 3,
    };
    const COMPARISON_TIMEOUT_HINT =
      'Narrow ref_areas or area_group, or lower change_years, then call again.';
    const isRange = (url: URL) => upstreamParams(url).has('timefrom');
    /** Stall and body timeouts past the test timeout, so they never end a hanging read in a timer's place. */
    const SLOW_BODY_TIMEOUTS = { ...FAST_TIMEOUTS, stallMs: 60_000, bodyMs: 60_000 };

    /** The youth-series catalog, with `/data/indicator` answered by `respond`; returns the data URLs requested. */
    function wireDataFetch(
      respond: (url: URL, signal: AbortSignal) => Response,
      options: WireOptions = {},
    ) {
      const urls: URL[] = [];
      let fixtures: FetchFn | undefined;
      const fetch: FetchFn = (input, init) => {
        const url = new URL(input);
        if (url.origin !== RPLUMBER_ORIGIN || url.pathname !== '/data/indicator') {
          if (!fixtures) throw new Error('fetch before wiring');
          return fixtures(input, init);
        }
        urls.push(url);
        return Promise.resolve(respond(url, init?.signal ?? new AbortController().signal));
      };
      const wired = wireServices({
        ...options,
        fixture: youthSeriesCatalogFixture(),
        rplumber: { ...options.rplumber, fetch },
      });
      fixtures = wired.http.fetch;
      return urls;
    }

    /** A 200 whose body sends the CSV header, then nothing until its request is aborted. */
    function hangingBody(signal: AbortSignal): Response {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(`${CSV_HEADER}\n`));
          signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
        },
      });
      return new Response(body, { status: 200 });
    }

    it('falls back to the two periods when the read of the years between outlasts its share of the budget', async () => {
      const urls = wireDataFetch(
        (url, signal) =>
          isRange(url) ? hangingBody(signal) : csvResponse(filterIndicatorCsv(YOUTH_CSV, url)),
        { observations: { perSeriesReadMs: 50 }, rplumber: { timeouts: SLOW_BODY_TIMEOUTS } },
      );
      const { result, enrichment } = await compare(ARE_2019);
      expect(urls.map(isRange)).toEqual([true, false]);
      expect(upstreamParams(urls[1] ?? new URL(RPLUMBER_ORIGIN)).get('time')).toBe('2019+2016');
      expect(result.rows[0]?.change).toMatchObject({
        from_period: '2016',
        delta: 1.539,
        break_in_series: null,
      });
      expect(enrichment.notice).toContain(
        "The periods from 2016 to 2019 were too many to read within this call's size and time limits, so only 2016 and 2019 were read:",
      );
    });

    it('fails Timeout with a narrowing hint when the fallback outlasts the deadline too, on both surfaces', async () => {
      // The deadline sits well past the read budget, so the fallback request is sent before it fires even under load
      const urls = wireDataFetch((_url, signal) => hangingBody(signal), {
        observations: { perSeriesReadMs: 50, latestDeadlineMs: 600 },
        rplumber: { timeouts: SLOW_BODY_TIMEOUTS },
      });
      const error = await failure(ARE_2019);
      expect(error.code).toBe(JsonRpcErrorCode.Timeout);
      expect(error.message).toBe(
        "The comparison did not finish within this call's 0.6 s time budget.",
      );
      expect(error.data).toMatchObject({ recovery: { hint: COMPARISON_TIMEOUT_HINT } });
      expect(urls.map(isRange)).toEqual([true, false]);

      const result = await runToolContract(compareGeographiesTool, ARE_2019);
      expect(result.isError).toBe(true);
      expect(contentText(result)).toContain(COMPARISON_TIMEOUT_HINT);
    });

    it("propagates the caller's cancellation of the read of the years between, with no fallback request", async () => {
      const controller = new AbortController();
      const urls = wireDataFetch((_url, signal) => {
        setTimeout(() => controller.abort(new Error('caller went away')), 20);
        return hangingBody(signal);
      });
      const ctx = createMockContext({
        errors: compareGeographiesTool.errors,
        signal: controller.signal,
      });
      await expect(compare(ARE_2019, ctx)).rejects.toThrow('caller went away');
      expect(urls.map(isRange)).toEqual([true]);
    });
  });

  it('a too-large period read without change_years still fails upstream_too_large: there is nothing to fall back to', async () => {
    const csv = `${fixtureText(INDICATOR_CSV.youthBreaks)}${'"ARE","BA:716","UNE_DEAP_SEX_AGE_RT","SEX_T","AGE_YTHADULT_Y15-24","2025",4.936,,,,"R1:3513"\n'.repeat(20)}`;
    wireYouth(INDICATOR_CSV.youthBreaks, {
      observations: { maxRows: 1 },
      routes: [dataRoute(() => csvResponse(csv))],
    });
    const error = await failure({
      dataset_id: UNE,
      ref_areas: ['ARE'],
      classif1: YOUTH,
      period: '2025',
    });
    expect(error.data).toMatchObject({ reason: 'upstream_too_large' });
  });

  it('stages every new change column, codes and labels, null for an area without a change', async () => {
    const canvas = canvasOn();
    wireYouth(INDICATOR_CSV.youthBreaks, { canvas, observations: { previewChars: 600 } });
    const ctx = newContext();
    const { result } = await compare(
      {
        dataset_id: UNE,
        ref_areas: ['UGA', 'ARE'],
        classif1: YOUTH,
        period: '2024',
        change_years: 10,
      },
      ctx,
    );
    const name = result.dataframe?.name ?? '';
    expect(name).toMatch(/^df_/);
    const canvasId = await ctx.state.get<string>('canvas-id');
    const instance = await canvas.acquire(canvasId ?? undefined, ctx);
    const staged = await instance.query(
      `SELECT ref_area, change_from_period, change_from_source, change_from_source_label, change_from_basis, change_from_obs_status, change_from_obs_status_label, change_from_note_codes, change_from_note_labels, change_source_changed, change_basis_changed, change_break_in_series FROM ${name} ORDER BY ref_area`,
    );
    expect(staged.rows).toEqual([
      // ARE has no 2014 value
      {
        ref_area: 'ARE',
        change_from_period: null,
        change_from_source: null,
        change_from_source_label: null,
        change_from_basis: null,
        change_from_obs_status: null,
        change_from_obs_status_label: null,
        change_from_note_codes: null,
        change_from_note_labels: null,
        change_source_changed: null,
        change_basis_changed: null,
        change_break_in_series: null,
      },
      {
        ref_area: 'UGA',
        change_from_period: '2014',
        change_from_source: 'BB:268',
        change_from_source_label: 'HIES - National Household Survey',
        change_from_basis: 'reported',
        change_from_obs_status: null,
        change_from_obs_status_label: null,
        change_from_note_codes: 'T5:1429;R1:3513',
        change_from_note_labels:
          'Unemployment definition: Two criteria (not in employment and seeking) | Repository: ILO-STATISTICS - Micro data processing',
        change_source_changed: true,
        change_basis_changed: false,
        change_break_in_series: false,
      },
    ]);
  });
});

describe('ranking and order', () => {
  it.each(['change_asc', 'change_desc'])(
    'requires a baseline for %s before any request',
    async (sort) => {
      const wired = wire();
      const result = await runToolContract(compareGeographiesTool, {
        dataset_id: UNE,
        ref_areas: ['KEN'],
        sort,
      });
      expect(result.structuredContent).toMatchObject({
        error: {
          code: JsonRpcErrorCode.ValidationError,
          data: {
            reason: 'change_years_required',
            recovery: { hint: expect.stringContaining('change_years') },
          },
        },
      });
      expect(contentText(result)).toContain('change_years');
      expect(wired.http.calls).toHaveLength(0);
    },
  );

  it.each([
    ['change_asc', 'X01', 'USA'],
    ['change_desc', 'USA', 'X01'],
  ])(
    'pages the full comparison by %s with a missing baseline last',
    async (sort, first, second) => {
      wire();
      const args = {
        dataset_id: UNE,
        ref_areas: ['KEN', 'USA', 'X01'],
        change_years: 1,
        sort,
        limit: 1,
      };
      for (const [offset, area] of [first, second, 'KEN'].entries()) {
        const result = await runToolContract(compareGeographiesTool, { ...args, offset });
        const output = result.structuredContent as Output;
        expect(areasOf(output)).toEqual([area]);
        const row = output.rows[0];
        if (area === 'X01') expect(row).not.toHaveProperty('rank');
        else expect(row?.rank).toBe(area === 'KEN' ? 1 : 2);
        if (area === 'KEN') expect(row).not.toHaveProperty('change');
        else expect(row?.change?.delta).toBe(area === 'USA' ? 0.26 : -0.013);
        expect(contentText(result)).toContain(
          `| ${area === 'X01' ? '—' : area === 'KEN' ? 1 : 2} | ${area} —`,
        );
        expect(output.next_offset).toBe(offset === 2 ? undefined : offset + 1);
      }
      const end = await runToolContract(compareGeographiesTool, { ...args, offset: 3 });
      expect(end.structuredContent).toMatchObject({ rows: [], shown: 0, truncated: false });
      expect(contentText(end)).toContain('past the end');
    },
  );

  it.each([
    ['value_desc', ['KEN', 'USA', 'X01']],
    ['value_asc', ['X01', 'KEN', 'USA']],
    ['ref_area', ['KEN', 'USA', 'X01']],
  ] as const)(
    'sort %s orders rows; rank stays by value with ties sharing it',
    async (sort, order) => {
      wire({ routes: [indicatorDataRoute(TIES_CSV)] });
      const { result } = await compare({ dataset_id: UNE, ref_areas: ['USA', 'KEN', 'X01'], sort });
      expect(areasOf(result)).toEqual(order);
      expect(Object.fromEntries(result.rows.map((row) => [row.ref_area, row.rank]))).toEqual({
        KEN: 1,
        USA: 1,
        X01: undefined,
      });
    },
  );
});

describe('slice', () => {
  it('fails invalid_slice for a breakdown the dataset lacks, with the contract recovery', async () => {
    const wired = wire();
    const error = await failure({
      dataset_id: 'SDG_0552_NOC_RT_A',
      ref_areas: ['KEN'],
      sex: 'T',
      classif1: 'AGE_YTHADULT_YGE15',
    });
    expect(error.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(error.data).toMatchObject({
      reason: 'invalid_slice',
      datasetId: 'SDG_0552_NOC_RT_A',
      fields: ['sex', 'classif1'],
      recovery: { hint: INVALID_SLICE_RECOVERY },
    });
    expect(error.message).toBe(
      'SDG_0552_NOC_RT_A has no sex or classif1 breakdown, so sex and classif1 cannot be set.',
    );
    expect(dataUrls(wired)).toHaveLength(0);
  });

  it('fails invalid_slice for a classif2 code on a dataset with one breakdown', async () => {
    wire();
    const error = await failure({
      dataset_id: UNE,
      ref_areas: ['USA'],
      classif2: 'DSB_STATUS_TOTAL',
    });
    expect(error.data).toMatchObject({ reason: 'invalid_slice', fields: ['classif2'] });
  });

  it('fails invalid_slice when a breakdown has no total and no code was given (deciles)', async () => {
    const wired = wire();
    const error = await failure({ dataset_id: 'LAP_2LID_QTL_RT_A', ref_areas: ['KEN'] });
    expect(error.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(error.data).toMatchObject({
      reason: 'invalid_slice',
      datasetId: 'LAP_2LID_QTL_RT_A',
      field: 'classif1',
      recovery: { hint: INVALID_SLICE_RECOVERY },
    });
    expect(error.message).toBe(
      'The classif1 breakdown of LAP_2LID_QTL_RT_A has no total code, so a classif1 code must be given.',
    );
    expect(dataUrls(wired)).toHaveLength(0);
  });

  it('fails structure_unavailable, an upstream fault, when a defaulted breakdown needs the unreachable structure', async () => {
    const wired = wire({ routes: [STRUCTURE_DOWN] });
    const args = { dataset_id: UNE, ref_areas: ['USA'] };
    const message = `The total codes of ${UNE} are unavailable, so classif1 has no default.`;
    const error = await failure(args);
    expect(error.code).toBe(JsonRpcErrorCode.ServiceUnavailable);
    expect(error.data).toMatchObject({
      reason: 'structure_unavailable',
      datasetId: UNE,
      fields: ['classif1'],
      recovery: { hint: STRUCTURE_UNAVAILABLE_RECOVERY },
    });
    expect(error.message).toBe(message);
    expect(dataUrls(wired)).toHaveLength(0);

    const result = await runToolContract(compareGeographiesTool, args);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.ServiceUnavailable,
        data: { reason: 'structure_unavailable', fields: ['classif1'] },
      },
    });
    const text = contentText(result);
    expect(text).toContain(message);
    expect(text).toContain(`Recovery: ${STRUCTURE_UNAVAILABLE_RECOVERY}`);
    expect(text).toContain('reason structure_unavailable');
  });

  it('structure_unavailable names every breakdown left without a default', async () => {
    wire({
      routes: [
        structureRoute('EMP_TEMP_SEX_INS_DSB_NB_A', () =>
          Promise.reject(new TypeError('fetch failed')),
        ),
      ],
    });
    const error = await failure({ dataset_id: 'EMP_TEMP_SEX_INS_DSB_NB_A', ref_areas: ['USA'] });
    expect(error.data).toMatchObject({
      reason: 'structure_unavailable',
      fields: ['classif1', 'classif2'],
    });
    expect(error.message).toBe(
      'The total codes of EMP_TEMP_SEX_INS_DSB_NB_A are unavailable, so classif1 and classif2 have no default.',
    );
  });

  it("compares an explicit slice without metadata, with the catalog's unit, and says the area coverage is unknown", async () => {
    wire({ routes: [STRUCTURE_DOWN] });
    const args = { dataset_id: UNE, ref_areas: ['USA', 'JOR'], classif1: 'AGE_YTHADULT_YGE15' };
    const { result, enrichment } = await compare(args);
    expect(result.dataset.unit).toEqual(UNE_UNIT_FROM_TOC);
    expect(result.slice).toEqual({
      sex: 'SEX_T',
      classif1: 'AGE_YTHADULT_YGE15',
      defaulted: ['sex'],
    });
    expect(areasOf(result)).toEqual(['USA']);
    // JOR's absence from the dataset cannot be read without the structure
    expect(result.missing).toEqual([
      { ref_area: 'JOR', label: 'Jordan', reason: 'no_value_in_window' },
    ]);
    const notice = `1 area has no value; see missing. ${UNE_COVERAGE_NOTICE}`;
    expect(enrichment.notice).toBe(notice);
    expect(render(result)).toContain('Unit: % (PT) · type Rate (RT) · multiplier 0 (units)');

    const contract = await runToolContract(compareGeographiesTool, args);
    expect(contract.isError).toBeFalsy();
    expect(contract.structuredContent).toMatchObject({ notice });
    expect(contentText(contract)).toContain(notice);
  });

  it('stages comparison rows with the catalog unit while metadata is unavailable', async () => {
    const canvas = canvasOn();
    wire({ canvas, observations: { previewChars: 1_200 }, routes: [STRUCTURE_DOWN] });
    const ctx = newContext();
    const { result } = await compare(
      { dataset_id: UNE, ref_areas: ['USA', 'X01', 'KEN'], classif1: 'AGE_YTHADULT_YGE15' },
      ctx,
    );
    const name = result.dataframe?.name ?? '';
    expect(name).toMatch(/^df_/);
    const canvasId = await ctx.state.get<string>('canvas-id');
    const instance = await canvas.acquire(canvasId ?? undefined, ctx);
    const staged = await instance.query(`SELECT DISTINCT unit, unit_multiplier FROM ${name}`);
    expect(staged.rows).toEqual([{ unit: '%', unit_multiplier: 0 }]);
  });

  it.each([undefined, 'AGE_YTHADULT_YGE15'])(
    'skips coverage when every area has a value with classif1 %s',
    async (classif1) => {
      const wired = wire({
        routes: [structureRoute(UNE, () => tooManyRequests('60'), 'ref_area')],
      });
      const result = await runToolContract(compareGeographiesTool, {
        dataset_id: UNE,
        ref_areas: ['USA'],
        classif1,
      });
      expect(result.structuredContent).toMatchObject({ rows: [USA_2025], missing: [] });
      expect(contentText(result)).toContain('4.282');
      expect(contentText(result)).not.toContain(UNE_COVERAGE_NOTICE);
      expect(
        callUrls(wired.http, (request) => isStructureRequest(request, UNE, 'ref_area')),
      ).toEqual([]);
    },
  );

  it('checks coverage when the only candidates are excluded projections', async () => {
    const wired = wire();
    const { result } = await compare({
      dataset_id: UNE,
      ref_areas: ['X01'],
      lookback_years: 1,
    });
    expect(result.missing).toEqual([
      { ref_area: 'X01', label: 'World', reason: 'no_value_in_window' },
    ]);
    expect(
      callUrls(wired.http, (request) => isStructureRequest(request, UNE, 'ref_area')),
    ).toHaveLength(1);
  });

  it('uses only the missing classif1 default and coverage lists, with no unit request', async () => {
    const wired = wire();
    const args = { dataset_id: UNE, ref_areas: ['USA', 'JOR'] };
    const { result, enrichment } = await compare(args);
    expect(result.dataset).toEqual(UNE_META);
    expect(result.missing).toEqual([{ ref_area: 'JOR', label: 'Jordan', reason: 'not_covered' }]);
    expect(enrichment.notice).toBe('1 area has no value; see missing.');
    expect(
      callUrls(wired.http, (request) => isStructureRequest(request)).map((url) =>
        url.searchParams.get('var'),
      ),
    ).toEqual(['classif1', 'ref_area']);
  });

  it('uses the default even when the area dictionary alone fails', async () => {
    wire({ routes: [structureRoute(UNE, () => Response.json([], { status: 503 }), 'ref_area')] });
    const result = await runToolContract(compareGeographiesTool, {
      dataset_id: UNE,
      ref_areas: ['USA', 'JOR'],
    });
    expect(result.structuredContent).toMatchObject({
      slice: { classif1: 'AGE_YTHADULT_YGE15' },
      missing: [{ ref_area: 'JOR', reason: 'no_value_in_window' }],
      notice: expect.stringContaining(UNE_COVERAGE_NOTICE),
    });
    expect(contentText(result)).toContain(UNE_COVERAGE_NOTICE);
  });

  it('says the catalog lists no unit for a dataset whose ToC row has none, without pointing at the label', async () => {
    const fixture = observationCatalogFixture();
    const row = tocRow(fixture, UNE);
    for (const key of ['unit_measure', 'unit_measure.label', 'unit_mult', 'unit_mult.label']) {
      delete row[key];
    }
    wire({ fixture });
    const args = { dataset_id: UNE, ref_areas: ['USA', 'JOR'] };
    const { result, enrichment } = await compare(args);
    expect(result.dataset).not.toHaveProperty('unit');
    const notice = `1 area has no value; see missing. The ILOSTAT catalog lists no unit for ${UNE}.`;
    expect(enrichment.notice).toBe(notice);
    expect(render(result)).toContain('Unit: not resolved');

    const contract = await runToolContract(compareGeographiesTool, args);
    expect(contract.structuredContent).toMatchObject({ notice });
    expect(contentText(contract)).toContain(notice);
  });
});

describe('routing', () => {
  it('stages a comparison larger than the preview on its first page; ranks, missing, and comparability cover the full comparison', async () => {
    const canvas = canvasOn();
    // A staged row with its change columns runs to ~800 characters, so the three areas pass this budget
    wire({ canvas, observations: { previewChars: 1_200 } });
    const ctx = newContext();
    const args = { dataset_id: UNE, ref_areas: ['USA', 'X01', 'KEN', 'JOR'], change_years: 1 };
    const { result, enrichment } = await compare({ ...args, limit: 1 }, ctx);
    const name = result.dataframe?.name ?? '';
    expect(name).toMatch(/^df_[A-Z0-9]{5}_[A-Z0-9]{5}$/);
    expect(result.dataframe).toEqual({
      name,
      row_count: 3,
      expires_at: '2026-09-27T12:00:00.000Z',
    });
    expect(result.rows.map((row) => [row.ref_area, row.rank])).toEqual([['KEN', 1]]);
    expect(result.next_offset).toBe(1);
    expect(result.missing).toHaveLength(1);
    expect(result.comparability.basis_counts).toEqual({
      reported: 2,
      modelled_estimate: 1,
      projection: 0,
    });
    // areas remain past the page, so truncated is true whether or not the dataframe holds them
    expect(enrichment).toMatchObject({ truncated: true, shown: 1, cap: 1 });
    expect(enrichment.notice).toContain(
      `Full result staged as ${name} (3 rows) — use ilostat_dataframe_describe to inspect its columns, then ilostat_dataframe_query to analyze it with SQL. Showing areas 1–1 of 3; ranks, missing, and comparability cover the full comparison. Pass next_offset as offset, with the same other arguments, for the next page.`,
    );

    // a later page stages nothing
    const later = await compare({ ...args, limit: 1, offset: 1 }, ctx);
    expect(areasOf(later.result)).toEqual(['X01']);
    expect(later.result.rows[0]).not.toHaveProperty('rank');
    expect(later.result.next_offset).toBe(2);
    expect(later.result).not.toHaveProperty('dataframe');
    expect(later.enrichment.notice).toContain(
      'Showing areas 2–2 of 3; ranks, missing, and comparability cover the full comparison. Pass next_offset as offset, with the same other arguments, for the next page.',
    );
    expect(later.enrichment.notice).not.toContain('Full result staged');

    const canvasId = await ctx.state.get<string>('canvas-id');
    const instance = await canvas.acquire(canvasId ?? undefined, ctx);
    const staged = await instance.query(
      `SELECT ref_area, rank, value, basis, source_label, change_from_period, change_delta FROM ${name} ORDER BY value DESC`,
    );
    expect(staged.rows).toEqual([
      {
        ref_area: 'KEN',
        rank: 1,
        value: 5.585,
        basis: 'reported',
        source_label: 'HS - Continuous household survey',
        change_from_period: null,
        change_delta: null,
      },
      {
        ref_area: 'X01',
        rank: null,
        value: 4.883,
        basis: 'modelled_estimate',
        source_label: 'ILO - Modelled Estimates',
        change_from_period: '2023',
        change_delta: -0.013,
      },
      {
        ref_area: 'USA',
        rank: 2,
        value: 4.282,
        basis: 'reported',
        source_label: 'LFS - Current Population Survey',
        change_from_period: '2024',
        change_delta: 0.26,
      },
    ]);
    // the first page's table is the only one: the later page staged nothing
    expect((await instance.describe()).map((table) => table.name)).toEqual([name]);
  });

  it.each([
    ['value_desc', ['KEN', 'X01', 'USA'], [1, undefined, 2]],
    ['value_asc', ['USA', 'X01', 'KEN'], [2, undefined, 1]],
  ] as const)(
    'with dataframes off, pages every area exactly once under %s, ranks, missing, and comparability the same on each page',
    async (sort, order, ranks) => {
      wire({ observations: { previewChars: 1_200 } });
      const args = { dataset_id: UNE, ref_areas: ['USA', 'X01', 'KEN', 'JOR'], sort };
      const pages: Awaited<ReturnType<typeof compare>>[] = [];
      // three areas with a value at one a page; a walk still going after one more never ends
      const maxPages = order.length + 1;
      let offset: number | undefined = 0;
      while (offset !== undefined) {
        if (pages.length === maxPages) {
          throw new Error(`next_offset still set after ${maxPages} pages`);
        }
        const page = await compare({ ...args, limit: 1, offset });
        pages.push(page);
        offset = page.result.next_offset;
      }
      expect(pages.map((page) => page.result.rows.map((row) => row.ref_area))).toEqual(
        order.map((area) => [area]),
      );
      expect(pages.flatMap((page) => page.result.rows.map((row) => row.rank))).toEqual(ranks);
      for (const { result } of pages) {
        expect(result).not.toHaveProperty('dataframe');
        expect(result.missing).toEqual([
          { ref_area: 'JOR', label: 'Jordan', reason: 'not_covered' },
        ]);
        expect(result.comparability).toEqual({
          periods: ['2025', '2024', '2021'],
          mixed_periods: true,
          basis_counts: { reported: 2, modelled_estimate: 1, projection: 0 },
          distinct_sources: 3,
        });
      }
      const [first, second, last] = pages;
      expect(first?.enrichment).toMatchObject({ truncated: true, shown: 1, cap: 1 });
      expect(first?.enrichment.notice).toContain(
        'Showing areas 1–1 of 3; ranks, missing, and comparability cover the full comparison. Dataframes are off in this deployment, so the comparison is not staged for SQL. Pass next_offset as offset, with the same other arguments, for the next page.',
      );
      expect(second?.enrichment.notice).toContain(
        'Showing areas 2–2 of 3; ranks, missing, and comparability cover the full comparison. Pass next_offset as offset, with the same other arguments, for the next page.',
      );
      expect(last?.result).not.toHaveProperty('next_offset');
      expect(last?.enrichment).toMatchObject({ truncated: false, shown: 1 });
      expect(last?.enrichment.notice).toContain(
        'Showing areas 3–3 of 3; ranks, missing, and comparability cover the full comparison.',
      );
      expect(last?.enrichment.notice).not.toContain('next_offset');
    },
  );

  it.each([3, 7])(
    'returns no areas and a notice, not an error, for offset %i at or past the end',
    async (offset) => {
      wire();
      const result = await runToolContract(compareGeographiesTool, {
        dataset_id: UNE,
        ref_areas: ['USA', 'X01', 'KEN'],
        offset,
      });
      expect(result.isError).toBeFalsy();
      const notice = `offset ${offset} is past the end of the 3 areas with a value.`;
      expect(result.structuredContent).toMatchObject({ rows: [], truncated: false, shown: 0 });
      expect(result.structuredContent).not.toHaveProperty('next_offset');
      expect((result.structuredContent as { notice: string }).notice).toContain(notice);
      expect(contentText(result)).toContain(notice);
    },
  );

  it('serves a repeat comparison from the response cache', async () => {
    const wired = wire();
    const args = { dataset_id: UNE, ref_areas: ['USA', 'KEN'] };
    const first = await compare(args);
    const second = await compare(args);
    expect(second.result).toEqual(first.result);
    expect(dataUrls(wired)).toHaveLength(1);
  });
});

describe('errors', () => {
  it('logs the reasons a caller’s input causes at notice, a retired dataset at warning, outages at error', () => {
    const severities = Object.fromEntries(
      (compareGeographiesTool.errors ?? []).map((entry: { reason: string; severity?: string }) => [
        entry.reason,
        entry.severity ?? 'error',
      ]),
    );
    expect(severities).toEqual({
      unknown_dataset: 'notice',
      unknown_code: 'notice',
      unknown_area_group: 'notice',
      bloc_membership_unavailable: 'error',
      areas_required: 'notice',
      change_years_required: 'notice',
      aggregates_unavailable: 'notice',
      invalid_slice: 'notice',
      invalid_period: 'notice',
      dataset_retired: 'warning',
      structure_unavailable: 'error',
      upstream_busy: 'error',
      catalog_unavailable: 'error',
    });
  });

  it('unknown_dataset: a well-formed ID the catalog lacks', async () => {
    const wired = wire();
    const error = await failure({ dataset_id: 'NOPE_A', ref_areas: ['USA'] });
    expect(error.code).toBe(JsonRpcErrorCode.NotFound);
    expect(error.data).toMatchObject({
      reason: 'unknown_dataset',
      datasetIds: ['NOPE_A'],
      recovery: {
        hint: 'Call ilostat_search_indicators to find a dataset ID — an indicator code plus _A, _Q, or _M, such as UNE_DEAP_SEX_AGE_RT_A.',
      },
    });
    expect(dataUrls(wired)).toHaveLength(0);
  });

  it('unknown_code: names the rejected area and breakdown codes', async () => {
    const wired = wire();
    const error = await failure({
      dataset_id: UNE,
      ref_areas: ['ZZZ', 'USA'],
      classif1: 'nope',
    });
    expect(error.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(error.data).toMatchObject({
      reason: 'unknown_code',
      rejected: { ref_areas: ['ZZZ'], classif1: ['NOPE'] },
      recovery: {
        hint: 'Call ilostat_list_reference with topic ref_areas for ref_areas, topic classifications for classif1 to find valid codes.',
      },
    });
    expect(dataUrls(wired)).toHaveLength(0);
  });

  it('unknown_area_group: a well-formed X code that is no group', async () => {
    wire();
    const error = await failure({ dataset_id: UNE, area_group: 'X99' });
    expect(error.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(error.data).toMatchObject({
      reason: 'unknown_area_group',
      recovery: {
        hint: 'Call ilostat_list_reference with topic area_groups to see the group codes area_group accepts.',
      },
    });
  });

  it.each([
    ['no areas', {}],
    ['only blank areas', { ref_areas: ['', ' '], area_group: '' }],
  ])('areas_required: %s', async (_label, areas) => {
    const wired = wire();
    const error = await failure({ dataset_id: UNE, ...areas });
    expect(error.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(error.data).toMatchObject({
      reason: 'areas_required',
      recovery: {
        hint: 'Pass ref_areas (ISO3 or X codes) or an area_group such as X06 for every African country; ilostat_list_reference topic area_groups lists the groups.',
      },
    });
    expect(error.message).toBe('Name the areas to compare.');
    expect(wired.http.calls.some((call) => isIndicatorData(call.request))).toBe(false);
  });

  it('aggregates_unavailable: an aggregate from a dataset without aggregate rows', async () => {
    const wired = wire();
    const error = await failure({ dataset_id: 'UNE_DEAP_SEX_AGE_RT_Q', ref_areas: ['X01'] });
    expect(error.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(error.data).toMatchObject({
      reason: 'aggregates_unavailable',
      datasetIds: ['UNE_DEAP_SEX_AGE_RT_Q'],
      aggregates: ['X01'],
      recovery: {
        hint: 'Request countries only, or use a dataset whose ilostat_describe_indicator output shows has_aggregates true, such as the ILO modelled estimates in database ILOEST.',
      },
    });
    expect(dataUrls(wired)).toHaveLength(0);
  });

  it('dataset_retired: the upstream 400 for a withdrawn catalog ID, with this tool’s recovery', async () => {
    wire({ routes: [dataRoute(() => retiredDatasetResponse())] });
    const error = await failure({ dataset_id: UNE, ref_areas: ['USA'] });
    expect(error.code).toBe(JsonRpcErrorCode.NotFound);
    expect(error.data).toMatchObject({
      reason: 'dataset_retired',
      recovery: {
        hint: 'The dataset was withdrawn upstream after the last catalog refresh; call ilostat_search_indicators for its current equivalent.',
      },
    });
  });

  it('upstream_busy: a 429 from the data endpoint', async () => {
    wire({ routes: [dataRoute(() => tooManyRequests('45'))] });
    const error = await failure({ dataset_id: UNE, ref_areas: ['USA'] });
    expect(error.code).toBe(JsonRpcErrorCode.RateLimited);
    expect(error.data).toMatchObject({
      reason: 'upstream_busy',
      retryable: true,
      retryAfter: 45,
      recovery: { hint: UPSTREAM_BUSY_RECOVERY },
    });
  });

  it('catalog_unavailable: the catalog could not be loaded', async () => {
    wire({
      routes: [
        {
          match: (request) => isRplumber(request, '/metadata/toc/ref_area'),
          respond: () => new Response('unavailable', { status: 503 }),
        },
      ],
    });
    const error = await failure({ dataset_id: UNE, ref_areas: ['USA'] });
    expect(error.code).toBe(JsonRpcErrorCode.ServiceUnavailable);
    expect(error.data).toMatchObject({
      reason: 'catalog_unavailable',
      retryable: true,
      recovery: { hint: CATALOG_UNAVAILABLE_RECOVERY },
    });
  });

  it('areas_required is answered during a catalog outage, not catalog_unavailable', async () => {
    wire({
      routes: [
        {
          match: (request) => isRplumber(request, '/metadata/toc/ref_area'),
          respond: () => new Response('unavailable', { status: 503 }),
        },
      ],
    });
    const error = await failure({ dataset_id: UNE });
    expect(error.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(error.data).toMatchObject({ reason: 'areas_required' });
  });

  it('invalid_slice for a breakdown the dataset lacks is decided before any structure request', async () => {
    const wired = wire();
    const error = await failure({ dataset_id: 'SDG_0552_NOC_RT_A', ref_areas: ['KEN'], sex: 'T' });
    expect(error.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(error.data).toMatchObject({ reason: 'invalid_slice', fields: ['sex'] });
    expect(callUrls(wired.http, (request) => isStructureRequest(request))).toEqual([]);
  });

  it.each([
    ['a dataset ID with a space', { dataset_id: 'UNE DEAP', ref_areas: ['USA'] }],
    ['a joined dataset ID', { dataset_id: `${UNE}+UNE_DEAP_SEX_AGE_RT_Q`, ref_areas: ['USA'] }],
    ['a malformed area code', { dataset_id: UNE, ref_areas: ['U\nS'] }],
    ['a malformed area group', { dataset_id: UNE, area_group: 'AFRICA' }],
    ['an unknown sex alias', { dataset_id: UNE, ref_areas: ['USA'], sex: 'X' }],
    ['a malformed period', { dataset_id: UNE, ref_areas: ['USA'], period: '2024-13' }],
    ['lookback_years 0', { dataset_id: UNE, ref_areas: ['USA'], lookback_years: 0 }],
    ['change_years 31', { dataset_id: UNE, ref_areas: ['USA'], change_years: 31 }],
    ['an unknown sort', { dataset_id: UNE, ref_areas: ['USA'], sort: 'rank' }],
  ])('invalid_arguments: %s fails the schema before any request', async (_label, args) => {
    const wired = wire();
    const result = await runToolContract(compareGeographiesTool, args);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.InvalidParams, data: { reason: 'invalid_arguments' } },
    });
    expect(wired.http.calls).toHaveLength(0);
  });
});

describe('format()', () => {
  it('renders the header, the comparison table, legend, missing, comparability, and attribution', async () => {
    wire();
    const { result } = await compare({
      dataset_id: UNE,
      ref_areas: ['USA', 'X01', 'KEN', 'JOR', 'ABW'],
    });
    const lines = render(result).split('\n');
    for (const line of [
      `## ${UNE} — Unemployment rate by sex and age (%)`,
      'Unit: % (PT) · type Rate (RT) · multiplier 0 (units)',
      'Slice: sex SEX_T · classif1 AGE_YTHADULT_YGE15 (defaulted: sex, classif1)',
      'Mode: latest · from 2016 · include_projections: false',
      '| rank | area | value | period | basis | status | source | notes | change |',
      '| 1 | KEN — Kenya (country) | 5.585 | 2021 | reported |  | BX:3465 — HS - Continuous household survey | R1:3513 |  |',
      '| — | X01 — World (aggregate) | 4.883 | 2024 | modelled_estimate |  | XA:8405 — ILO - Modelled Estimates |  |  |',
      '| 2 | USA — United States of America (country) | 4.282 | 2025 | reported | B | BA:453 — LFS - Current Population Survey | I11:264, R1:3513, R1:2803, T2:85 |  |',
      '**Status flags:**',
      '- B — Break in series',
      '**Notes:**',
      '- T2:85 — Age coverage - minimum age: 16 years old',
      '**Missing:**',
      '- JOR — Jordan: not_covered',
      '- ABW — Aruba: no_value_in_window',
      '**Comparability:** periods 2025, 2024, 2021 · mixed_periods: true · reported 2 · modelled_estimate 1 · projection 0 · 3 distinct sources',
      ATTRIBUTION,
    ]) {
      expect(lines).toContain(line);
    }
  });

  it('renders the period-mode line and the change cell', async () => {
    wire();
    const { result } = await compare({
      dataset_id: UNE,
      ref_areas: ['USA'],
      period: '2025',
      change_years: 2,
    });
    const lines = render(result).split('\n');
    expect(lines).toContain(
      'Mode: period · period 2025 · change over 2 years · include_projections: false',
    );
    expect(lines).toContain(
      '| 1 | USA — United States of America (country) | 4.282 | 2025 | reported | B | BA:453 — LFS - Current Population Survey | I11:264, R1:3513, R1:2803, T2:85 | 0.644 since 2023 (3.638; BA:453 — LFS - Current Population Survey; reported; notes R1:3513, T2:85) — break in series |',
    );
  });

  it('escapes pipes and flattens line breaks in upstream labels inside table cells', async () => {
    const fixture = observationCatalogFixture();
    const source = fixture.dictionaries.source?.find((row) => row.source === 'BA:453');
    if (source) source['source.label'] = 'LFS | Current\nPopulation Survey';
    wire({ fixture });
    const { result } = await compare({ dataset_id: UNE, ref_areas: ['USA'] });
    expect(result.rows[0]?.source_label).toBe('LFS | Current\nPopulation Survey');
    expect(render(result)).toContain('| BA:453 — LFS \\| Current Population Survey |');
  });
});

describe('format() with hostile upstream codes', () => {
  it('flattens line breaks and escapes pipes in upstream codes, verbatim in structuredContent', async () => {
    const csv = [
      `${CSV_HEADER},"note_source"`,
      '"USA","BA:453","UNE_DEAP_SEX_AGE_RT","SEX_T","AGE_YTHADULT_YGE15","2024\n## p|q",5,"B\n## s|t","R1:3513\n## n|m"',
      '"USA","BA:453","UNE_DEAP_SEX_AGE_RT","SEX_T","AGE_YTHADULT_YGE15","2023\n## p|q",4,,',
      '',
    ].join('\n');
    wire({ routes: [dataRoute(() => csvResponse(csv))] });
    const result = await runToolContract(compareGeographiesTool, {
      dataset_id: UNE,
      ref_areas: ['USA'],
      change_years: 1,
    });
    expect(result.isError).toBeFalsy();
    expect((result.structuredContent as Output).rows[0]).toMatchObject({
      period: '2024\n## p|q',
      obs_status: 'B\n## s|t',
      notes: ['R1:3513\n## n|m'],
      change: { from_period: '2023\n## p|q', from_value: 4, delta: 1 },
    });
    const lines = contentText(result).split('\n');
    expect(lines).toContain(
      '| 1 | USA — United States of America (country) | 5 | 2024 ## p\\|q | reported | B ## s\\|t | BA:453 — LFS - Current Population Survey | R1:3513 ## n\\|m | 1 since 2023 ## p\\|q (4; BA:453 — LFS - Current Population Survey; reported) — same source and basis, no break in series |',
    );
    expect(lines.some((line) => line.startsWith('**Comparability:** periods 2024 ## p|q ·'))).toBe(
      true,
    );
    expect(lines.filter((line) => /^## [a-z]\|/.test(line))).toEqual([]);
  });

  it('renders status and note codes named like Object.prototype members as codes, verbatim in structuredContent', async () => {
    const csv = [
      `${CSV_HEADER},"note_source"`,
      '"USA","BA:453","UNE_DEAP_SEX_AGE_RT","SEX_T","AGE_YTHADULT_YGE15","2024",5,"__proto__",',
      '"KEN","BA:7008","UNE_DEAP_SEX_AGE_RT","SEX_T","AGE_YTHADULT_YGE15","2024",4,"constructor","toString"',
      '',
    ].join('\n');
    wire({ routes: [dataRoute(() => csvResponse(csv))] });
    const result = await runToolContract(compareGeographiesTool, {
      dataset_id: UNE,
      ref_areas: ['USA', 'KEN'],
    });
    expect(result.isError).toBeFalsy();
    const output = result.structuredContent as Output;
    expect(output.rows.map((row) => [row.ref_area, row.obs_status, row.notes])).toEqual([
      ['USA', '__proto__', []],
      ['KEN', 'constructor', ['toString']],
    ]);
    // The output schema's record parse drops a __proto__ key, so that code has no label.
    expect(Object.keys(output.legend.obs_status)).toEqual(['constructor']);
    expect(Object.keys(output.legend.notes)).toEqual(['toString']);
    const text = contentText(result);
    expect(text).not.toMatch(/function|\[object Object\]/);
    const lines = text.split('\n');
    expect(lines.filter((line) => line.startsWith('| 1 | USA'))[0]).toContain(' | __proto__ | ');
    expect(lines.filter((line) => line.startsWith('| 2 | KEN'))[0]).toContain(
      ' | constructor | BA:7008',
    );
    expect(lines).toContain('- constructor — Not in the ILOSTAT dictionary');
    expect(lines).toContain('- toString — Not in the ILOSTAT dictionary');
  });
});

describe('contract envelope (runToolContract)', () => {
  it('a full page validates and carries the same data on both surfaces', async () => {
    wire();
    const result = await runToolContract(compareGeographiesTool, {
      dataset_id: UNE,
      ref_areas: ['USA', 'X01', 'KEN', 'JOR'],
    });
    expect(result.isError).toBeFalsy();
    const structured = result.structuredContent as Output & Record<string, unknown>;
    expect(structured).toMatchObject({ truncated: false, shown: 3, cap: 50 });
    expect(structured).not.toHaveProperty('next_offset');
    const text = contentText(result);
    expect(text).not.toContain('next_offset');
    for (const row of structured.rows) {
      expect(text).toContain(
        `| ${row.rank ?? '—'} | ${row.ref_area} — ${row.label} (${row.kind}) | ${row.value} | ${row.period} | ${row.basis} |`,
      );
    }
    for (const fragment of [
      '- JOR — Jordan: not_covered',
      '**Applied filters:** dataset UNE_DEAP_SEX_AGE_RT_A · ref_areas USA, X01, KEN, JOR · 4 areas · sex SEX_T · classif1 AGE_YTHADULT_YGE15 · time_from 2016 · best_source upstream default (yes)',
      'Values span 3 periods, 2021 to 2025; pass period for a like-for-like comparison.',
      ATTRIBUTION,
    ]) {
      expect(text).toContain(fragment);
    }
  });

  it('an all-missing page validates with empty rows and the missing list on both surfaces', async () => {
    wire();
    const result = await runToolContract(compareGeographiesTool, {
      dataset_id: UNE,
      ref_areas: ['JOR', 'ABW'],
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      rows: [],
      legend: { obs_status: {}, notes: {} },
      missing: [
        { ref_area: 'JOR', reason: 'not_covered' },
        { ref_area: 'ABW', reason: 'no_value_in_window' },
      ],
      comparability: {
        periods: [],
        mixed_periods: false,
        basis_counts: { reported: 0, modelled_estimate: 0, projection: 0 },
        distinct_sources: 0,
      },
      truncated: false,
      shown: 0,
      notice: '2 areas have no value; see missing.',
    });
    const text = contentText(result);
    expect(text).toContain('**Comparability:** periods none · mixed_periods: false');
    expect(text).toContain('- ABW — Aruba: no_value_in_window');
    expect(text).toContain('2 areas have no value; see missing.');
  });

  it('an all-missing comparison at a later offset adds no past-the-end sentence on either surface', async () => {
    wire();
    const result = await runToolContract(compareGeographiesTool, {
      dataset_id: UNE,
      ref_areas: ['JOR', 'ABW'],
      offset: 1,
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      rows: [],
      missing: [
        { ref_area: 'JOR', reason: 'not_covered' },
        { ref_area: 'ABW', reason: 'no_value_in_window' },
      ],
      shown: 0,
      notice: '2 areas have no value; see missing.',
    });
    expect(result.structuredContent).not.toHaveProperty('next_offset');
    const text = contentText(result);
    expect(text).toContain('2 areas have no value; see missing.');
    expect(text).not.toContain('past the end');
  });

  it('counts one modelled and one reported value in the singular on both surfaces', async () => {
    wire();
    const result = await runToolContract(compareGeographiesTool, {
      dataset_id: UNE,
      ref_areas: ['USA', 'X01', 'KEN'],
      period: 2025,
      change_years: 2,
    });
    const notice =
      "1 value is an ILO modelled estimate and 1 is reported; they are not directly comparable. 2 of 2 changes are not like-for-like (source changed 0, basis changed 1, break in series 1); each row's change says which. 1 area has no value; see missing.";
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({ notice });
    expect(contentText(result)).toContain(notice);
  });

  it('says 1 area, change over 1 year, and 1 distinct source in the singular on both surfaces', async () => {
    wire();
    const result = await runToolContract(compareGeographiesTool, {
      dataset_id: UNE,
      ref_areas: ['USA'],
      period: 2025,
      change_years: 1,
    });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      change_years: 1,
      comparability: { distinct_sources: 1 },
      applied_filters: { ref_area_count: 1 },
    });
    const lines = contentText(result).split('\n');
    expect(lines).toContain(
      'Mode: period · period 2025 · change over 1 year · include_projections: false',
    );
    expect(lines).toContain(
      '**Comparability:** periods 2025 · mixed_periods: false · reported 1 · modelled_estimate 0 · projection 0 · 1 distinct source',
    );
    expect(lines.find((line) => line.startsWith('**Applied filters:**'))).toContain(
      ' · ref_areas USA · 1 area · ',
    );
  });

  it('a partial page validates as truncated: the same rows, next_offset, and notice on both surfaces', async () => {
    wire({ observations: { previewChars: 1_200 } });
    const result = await runToolContract(compareGeographiesTool, {
      dataset_id: UNE,
      ref_areas: ['USA', 'X01', 'KEN'],
      limit: 2,
    });
    expect(result.isError).toBeFalsy();
    const structured = result.structuredContent as Output & { notice: string };
    expect(structured).toMatchObject({ truncated: true, shown: 2, cap: 2, next_offset: 2 });
    expect(areasOf(structured)).toEqual(['KEN', 'X01']);
    const disclosure =
      'Showing areas 1–2 of 3; ranks, missing, and comparability cover the full comparison. Dataframes are off in this deployment, so the comparison is not staged for SQL. Pass next_offset as offset, with the same other arguments, for the next page.';
    expect(structured.notice).toContain(disclosure);
    const text = contentText(result);
    for (const row of structured.rows) {
      expect(text).toContain(
        `| ${row.rank ?? '—'} | ${row.ref_area} — ${row.label} (${row.kind}) | ${row.value} | ${row.period} | ${row.basis} |`,
      );
    }
    expect(text).not.toContain('| 2 | USA');
    expect(text).toContain('**next_offset:** 2');
    expect(text).toContain(disclosure);
  });

  it('a staged page validates as truncated and names the dataframe on both surfaces', async () => {
    const canvas = canvasOn();
    wire({ canvas, observations: { previewChars: 1_200 } });
    const result = await runToolContract(compareGeographiesTool, {
      dataset_id: UNE,
      ref_areas: ['USA', 'X01', 'KEN'],
      limit: 2,
    });
    expect(result.isError).toBeFalsy();
    const structured = result.structuredContent as Output & { notice: string };
    const name = structured.dataframe?.name ?? '';
    expect(name).toMatch(/^df_/);
    expect(structured).toMatchObject({ truncated: true, shown: 2, cap: 2, next_offset: 2 });
    expect(structured.rows).toHaveLength(2);
    const disclosure = `Full result staged as ${name} (3 rows) — use ilostat_dataframe_describe to inspect its columns, then ilostat_dataframe_query to analyze it with SQL. Showing areas 1–2 of 3; ranks, missing, and comparability cover the full comparison. Pass next_offset as offset, with the same other arguments, for the next page.`;
    expect(structured.notice).toContain(disclosure);
    const text = contentText(result);
    expect(text).toContain(disclosure);
    expect(text).toContain('**next_offset:** 2');
    expect(text).toContain(`**Dataframe:** ${name} (3 rows, expires 2026-09-27T12:00:00.000Z)`);
  });

  it('a declared failure reaches both surfaces with its reason and recovery', async () => {
    wire();
    const result = await runToolContract(compareGeographiesTool, { dataset_id: UNE });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.ValidationError, data: { reason: 'areas_required' } },
    });
    const text = contentText(result);
    expect(text).toContain('Name the areas to compare.');
    expect(text).toContain(
      'Recovery: Pass ref_areas (ISO3 or X codes) or an area_group such as X06 for every African country; ilostat_list_reference topic area_groups lists the groups.',
    );
    expect(text).toContain('reason areas_required');
  });
});
