/**
 * @fileoverview Tests for the cross-area comparison behind
 * `ilostat_compare_geographies`, over rows decoded against the recorded catalog:
 * the latest non-projected value per area (a reported value newer than the
 * modelled cutoff kept, modelled projections skipped unless asked), period mode,
 * the change over N years with its delta rounded, ranks shared by ties under
 * every sort, the missing-area reasons and their precedence, the comparability
 * summary, and the staged row form against its explicit column schema.
 * @module tests/services/observations/comparison.test
 */

import { createFetchMock, createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { requestContextService } from '@cyanheads/mcp-ts-core/utils';
import { beforeAll, describe, expect, it } from 'vitest';
import { CatalogService } from '@/services/catalog/catalog-service.js';
import type { CatalogSnapshot } from '@/services/catalog/types.js';
import {
  applyCoverage,
  type Candidate,
  type Change,
  COMPARISON_COLUMNS,
  type CompareInput,
  compareAreas,
  toComparisonRow,
} from '@/services/observations/comparison.js';
import {
  decodeObservation,
  type ResolvedDataset,
} from '@/services/observations/observation-rows.js';
import { type IndicatorDataParams, RplumberClient } from '@/services/rplumber/rplumber-client.js';
import type { RawObservation } from '@/services/rplumber/types.js';
import {
  catalogRoutes,
  clientOptions,
  FIXED_NOW,
  fixtureText,
  INDICATOR_CSV,
  indicatorDataRoute,
  observationCatalogFixture,
} from '../../helpers/ilostat-upstream.js';
import { guardNetwork } from '../../helpers/network-guard.js';

guardNetwork();

/** The areas the recorded UNE_DEAP_SEX_AGE_RT structure constrains REF_AREA to. */
const COVERED = new Set(['ABW', 'KEN', 'USA', 'X01', 'X06']);

let snapshot: CatalogSnapshot;
let resolved: ResolvedDataset;

beforeAll(async () => {
  const http = createFetchMock(catalogRoutes(observationCatalogFixture()));
  const catalog = new CatalogService({
    rplumber: new RplumberClient(clientOptions(http.fetch)),
    refreshIntervalMs: 0,
    now: () => FIXED_NOW,
  });
  try {
    snapshot = await catalog.ready(createMockContext());
    const dataset = snapshot.datasets.get('UNE_DEAP_SEX_AGE_RT_A');
    const indicator = snapshot.indicatorsByCode.get('UNE_DEAP_SEX_AGE_RT');
    if (!dataset || !indicator) throw new Error('fixture catalog lacks UNE_DEAP_SEX_AGE_RT_A');
    resolved = { dataset, cutoff: catalog.projectionCutoff(indicator, snapshot) };
  } finally {
    catalog.dispose();
  }
});

const decode = (raw: RawObservation) => decodeObservation(raw, snapshot, resolved);

/** The compare slice (SEX_T, 15+ unless `params` names another) of a recorded CSV, read through the client as the service reads it. */
async function upstreamRows(
  params: Omit<IndicatorDataParams, 'datasetIds'>,
  csv: string = INDICATOR_CSV.uneDeap,
): Promise<RawObservation[]> {
  const http = createFetchMock([indicatorDataRoute(fixtureText(csv))]);
  const client = new RplumberClient(clientOptions(http.fetch));
  try {
    const url = client.indicatorDataUrl({
      datasetIds: ['UNE_DEAP_SEX_AGE_RT_A'],
      sex: ['SEX_T'],
      classif1: ['AGE_YTHADULT_YGE15'],
      ...params,
    });
    const scope = requestContextService.createRequestContext({ operation: 'comparison-test' });
    const rows: RawObservation[] = [];
    for await (const raw of await client.streamIndicatorData(
      url,
      scope,
      new AbortController().signal,
      500_000,
    )) {
      rows.push(raw);
    }
    return rows;
  } finally {
    client.dispose();
  }
}

/** Rows with a value, per area, classed by basis — the service's candidate map. */
function candidatesOf(rows: readonly RawObservation[]): Map<string, Candidate[]> {
  const byArea = new Map<string, Candidate[]>();
  for (const raw of rows) {
    if (raw.value === undefined) continue;
    const list = byArea.get(raw.refArea) ?? [];
    list.push({ raw: { ...raw, value: raw.value }, basis: decode(raw).basis });
    byArea.set(raw.refArea, list);
  }
  return byArea;
}

const raw = (
  refArea: string,
  period: string,
  value: number,
  source = 'BA:453',
  marks: Pick<RawObservation, 'notes' | 'obsStatus'> = { notes: [] },
): RawObservation => ({
  refArea,
  source,
  indicator: 'UNE_DEAP_SEX_AGE_RT',
  sex: 'SEX_T',
  classif1: 'AGE_YTHADULT_YGE15',
  period,
  value,
  ...marks,
});

/** The status `B` and `I11:264` note upstream sets together on a break year. */
const BREAK = { obsStatus: 'B', notes: ['I11:264', 'R1:3513'] };

function compare({
  coveredAreas,
  ...overrides
}: Partial<CompareInput> &
  Pick<CompareInput, 'areas' | 'candidates'> & { coveredAreas?: ReadonlySet<string> }) {
  const result = compareAreas({
    decode,
    // FIXED_NOW's 2026 less the default 10-year lookback
    mode: { kind: 'latest', includeProjections: false, fromYear: 2016 },
    sort: 'value_desc',
    ...overrides,
  });
  if (coveredAreas) applyCoverage(result.missing, coveredAreas);
  return result;
}

/** A change's period, value, and delta. */
const delta = (change: Change | undefined) =>
  change && { fromPeriod: change.from.period, fromValue: change.from.value, delta: change.delta };

/** A change's provenance flags. */
const flags = (change: Change | undefined) =>
  change && {
    sourceChanged: change.sourceChanged,
    basisChanged: change.basisChanged,
    breakInSeries: change.breakInSeries,
  };

const summary = (result: ReturnType<typeof compareAreas>) =>
  result.entries.map(({ rank, row, change }) => ({
    rank,
    area: row.ref_area,
    period: row.period,
    value: row.value,
    basis: row.basis,
    ...(change ? { change: delta(change) } : {}),
  }));

describe('latest mode', () => {
  it('keeps a reported value newer than the cutoff and skips modelled projections', async () => {
    expect(resolved.cutoff).toMatchObject({ projectionAfterYear: 2024, rule: 'catalog_edition' });
    const rows = await upstreamRows({
      refAreas: ['USA', 'X01', 'KEN', 'ABW', 'JOR'],
      timeFrom: 2016,
    });
    const result = compare({
      areas: ['USA', 'X01', 'KEN', 'ABW', 'JOR'],
      candidates: candidatesOf(rows),
      coveredAreas: COVERED,
    });
    expect(summary(result)).toEqual([
      { rank: 1, area: 'KEN', period: '2021', value: 5.585, basis: 'reported' },
      { rank: null, area: 'X01', period: '2024', value: 4.883, basis: 'modelled_estimate' },
      { rank: 2, area: 'USA', period: '2025', value: 4.282, basis: 'reported' },
    ]);
    expect(result.missing).toEqual([
      { refArea: 'ABW', reason: 'no_value_in_window' },
      { refArea: 'JOR', reason: 'not_covered' },
    ]);
    expect(result.periods).toEqual(['2025', '2024', '2021']);
    expect(result.mixedPeriods).toBe(true);
    expect(result.basisCounts).toEqual({ reported: 2, modelled_estimate: 1, projection: 0 });
    expect(result.distinctSources).toBe(3);
  });

  it('takes the latest projection when projections are included', async () => {
    const rows = await upstreamRows({ refAreas: ['X01'], timeFrom: 2016 });
    const result = compare({
      areas: ['X01'],
      candidates: candidatesOf(rows),
      mode: { kind: 'latest', includeProjections: true, fromYear: 2016 },
    });
    expect(summary(result)).toEqual([
      { rank: 1, area: 'X01', period: '2027', value: 4.842, basis: 'projection' },
    ]);
    expect(result.basisCounts).toEqual({ reported: 0, modelled_estimate: 0, projection: 1 });
  });

  it('reports an area whose window holds only projections as having no value in it', async () => {
    const rows = await upstreamRows({ refAreas: ['X01'], timeFrom: 2025 });
    const result = compare({
      areas: ['X01'],
      candidates: candidatesOf(rows),
      coveredAreas: COVERED,
    });
    expect(result.entries).toEqual([]);
    expect(result.missing).toEqual([{ refArea: 'X01', reason: 'no_value_in_window' }]);
    expect(result.periods).toEqual([]);
    expect(result.mixedPeriods).toBe(false);
    expect(result.distinctSources).toBe(0);
  });

  it('never picks a latest value before fromYear, though a row there still serves as the change base', () => {
    const result = compare({
      areas: ['USA', 'KEN'],
      candidates: candidatesOf([
        raw('USA', '2025Q1', 4),
        raw('USA', '2024Q4', 5),
        raw('USA', '2024Q1', 4.5),
        raw('KEN', '2024Q4', 6),
      ]),
      mode: { kind: 'latest', includeProjections: false, fromYear: 2025 },
      changeYears: 1,
    });
    expect(summary(result)).toEqual([
      {
        rank: 1,
        area: 'USA',
        period: '2025Q1',
        value: 4,
        basis: 'reported',
        change: { fromPeriod: '2024Q1', fromValue: 4.5, delta: -0.5 },
      },
    ]);
    expect(result.missing).toEqual([{ refArea: 'KEN', reason: 'no_value_in_window' }]);
  });
});

describe('period mode', () => {
  it('takes the exact period whatever its basis, with the change from N years before', async () => {
    const rows = await upstreamRows({ refAreas: ['USA', 'X01', 'KEN'], time: ['2023', '2025'] });
    const result = compare({
      areas: ['USA', 'X01', 'KEN'],
      candidates: candidatesOf(rows),
      coveredAreas: COVERED,
      mode: { kind: 'period', period: '2025' },
      changeYears: 2,
    });
    expect(summary(result)).toEqual([
      {
        rank: null,
        area: 'X01',
        period: '2025',
        value: 4.869,
        basis: 'projection',
        change: { fromPeriod: '2023', fromValue: 4.896, delta: -0.027 },
      },
      {
        rank: 1,
        area: 'USA',
        period: '2025',
        value: 4.282,
        basis: 'reported',
        change: { fromPeriod: '2023', fromValue: 3.638, delta: 0.644 },
      },
    ]);
    expect(result.missing).toEqual([{ refArea: 'KEN', reason: 'no_value_for_period' }]);
    expect(result.mixedPeriods).toBe(false);
  });

  it('shifts a sub-annual period by whole years for the change', () => {
    const result = compare({
      areas: ['USA'],
      candidates: candidatesOf([raw('USA', '2024Q2', 4.1), raw('USA', '2023Q2', 3.6)]),
      mode: { kind: 'period', period: '2024Q2' },
      changeYears: 1,
    });
    expect(delta(result.entries[0]?.change)).toEqual({
      fromPeriod: '2023Q2',
      fromValue: 3.6,
      delta: 0.5,
    });
  });

  it('omits the change when the base period has no value', () => {
    const result = compare({
      areas: ['USA'],
      candidates: candidatesOf([raw('USA', '2025', 4.282)]),
      changeYears: 10,
    });
    expect(result.entries[0]).not.toHaveProperty('change');
  });
});

describe('change provenance and breaks', () => {
  /** The recorded youth series of `areas` from `from` to `to`, as period mode reads them. */
  const youth = (areas: string[], from: number, to: number) =>
    upstreamRows(
      { refAreas: areas, classif1: ['AGE_YTHADULT_Y15-24'], timeFrom: from, timeTo: to },
      INDICATOR_CSV.youthBreaks,
    );
  const periodChange = (
    candidates: Map<string, Candidate[]>,
    area: string,
    period: string,
    changeYears: number,
  ) =>
    compare({ areas: [area], candidates, mode: { kind: 'period', period }, changeYears }).entries[0]
      ?.change;

  it("keeps the baseline's source and notes, and flags a source change with no break of the current source", async () => {
    // UGA 2024 is the census AA:1745 and 2021 is BA:13047; no row lies between them
    const change = periodChange(candidatesOf(await youth(['UGA'], 2021, 2024)), 'UGA', '2024', 3);
    expect(delta(change)).toEqual({ fromPeriod: '2021', fromValue: 5.154, delta: 5.974 });
    expect(change?.from).toMatchObject({
      source: 'BA:13047',
      basis: 'reported',
      obs_status: null,
      note_codes: 'R1:3513',
    });
    expect(flags(change)).toEqual({
      sourceChanged: true,
      basisChanged: false,
      breakInSeries: false,
    });
  });

  it('flags a break marked between the endpoints on the same source', async () => {
    // ARE BA:716 marks its break in 2017, inside 2016–2019; neither endpoint carries it
    const change = periodChange(candidatesOf(await youth(['ARE'], 2016, 2019)), 'ARE', '2019', 3);
    expect(delta(change)).toEqual({ fromPeriod: '2016', fromValue: 6.042, delta: 1.539 });
    expect(change?.from).toMatchObject({ obs_status: null, note_codes: null });
    expect(flags(change)).toEqual({
      sourceChanged: false,
      basisChanged: false,
      breakInSeries: true,
    });
  });

  it('does not count a break marked on the baseline alone: it came before the span', async () => {
    const change = periodChange(candidatesOf(await youth(['ARE'], 2017, 2020)), 'ARE', '2020', 3);
    expect(change?.from).toMatchObject({
      period: '2017',
      obs_status: 'B',
      obs_status_label: 'Break in series',
      note_codes: 'I11:264;R1:3513',
    });
    expect(change?.breakInSeries).toBe(false);
  });

  it('flags a break marked on the current value', () => {
    const change = periodChange(
      candidatesOf([raw('USA', '2025', 4.282, 'BA:453', BREAK), raw('USA', '2023', 3.638)]),
      'USA',
      '2025',
      2,
    );
    expect(change?.breakInSeries).toBe(true);
  });

  it('reads a B status alone and an I11 note alone each as a break', () => {
    for (const marks of [{ obsStatus: 'B', notes: [] }, { notes: ['I11:3256'] }]) {
      const change = periodChange(
        candidatesOf([
          raw('USA', '2025', 4),
          raw('USA', '2024', 4.1, 'BA:453', marks),
          raw('USA', '2023', 3.6),
        ]),
        'USA',
        '2025',
        2,
      );
      expect(change?.breakInSeries).toBe(true);
    }
  });

  it('ignores a break on another source between the endpoints', () => {
    const change = periodChange(
      candidatesOf([
        raw('USA', '2025', 4),
        raw('USA', '2024', 4.1, 'BB:999', BREAK),
        raw('USA', '2023', 3.6),
      ]),
      'USA',
      '2025',
      2,
    );
    expect(flags(change)).toEqual({
      sourceChanged: false,
      basisChanged: false,
      breakInSeries: false,
    });
  });

  it('on a monthly series scans only after the baseline month up to the period month', () => {
    const months = (marked: string) =>
      candidatesOf(
        ['2024M06', '2024M09', '2023M06', '2023M03', '2023M07'].map((period) =>
          raw('USA', period, 4, 'BA:453', period === marked ? BREAK : { notes: [] }),
        ),
      );
    // 2023M03 precedes the baseline and 2024M09 follows the period, though both share their years
    for (const marked of ['2023M03', '2024M09', '2023M06']) {
      expect(periodChange(months(marked), 'USA', '2024M06', 1)?.breakInSeries).toBe(false);
    }
    expect(periodChange(months('2023M07'), 'USA', '2024M06', 1)?.breakInSeries).toBe(true);
    expect(periodChange(months('2024M06'), 'USA', '2024M06', 1)?.breakInSeries).toBe(true);
  });

  it('flags a basis change: a modelled baseline against a projection', () => {
    const change = periodChange(
      candidatesOf([raw('X01', '2026', 12.304, 'XA:8405'), raw('X01', '2023', 12.272, 'XA:8405')]),
      'X01',
      '2026',
      3,
    );
    expect(change?.from.basis).toBe('modelled_estimate');
    expect(flags(change)).toEqual({
      sourceChanged: false,
      basisChanged: true,
      breakInSeries: false,
    });
  });

  it('with only the endpoints read, keeps a break the current value marks and leaves the rest unknown', () => {
    const endpoints = (marks: Pick<RawObservation, 'notes' | 'obsStatus'>) =>
      compare({
        areas: ['USA'],
        candidates: candidatesOf([raw('USA', '2025', 4, 'BA:453', marks), raw('USA', '2023', 3.6)]),
        mode: { kind: 'period', period: '2025' },
        changeYears: 2,
        betweenRead: false,
      }).entries[0];
    expect(endpoints(BREAK)?.change?.breakInSeries).toBe(true);
    const unmarked = endpoints({ notes: [] });
    expect(unmarked?.change?.breakInSeries).toBeNull();
    // The staged column carries the unknown as a null, beside the endpoint flags still set
    expect(unmarked && toComparisonRow(unmarked)).toMatchObject({
      change_source_changed: false,
      change_basis_changed: false,
      change_break_in_series: null,
    });
  });

  it('applies the same scan in latest mode, over the rows the window fetched', () => {
    const [entry] = compare({
      areas: ['USA'],
      candidates: candidatesOf([
        raw('USA', '2025', 4),
        raw('USA', '2024', 4.1, 'BA:453', BREAK),
        raw('USA', '2022', 3.6),
      ]),
      changeYears: 3,
    }).entries;
    expect(entry?.change?.breakInSeries).toBe(true);
  });

  it('leaves comparability counting the current values only', async () => {
    const result = compare({
      areas: ['UGA'],
      candidates: candidatesOf(await youth(['UGA'], 2021, 2024)),
      mode: { kind: 'period', period: '2024' },
      changeYears: 3,
    });
    expect(result.distinctSources).toBe(1);
    expect(result.basisCounts).toEqual({ reported: 1, modelled_estimate: 0, projection: 0 });
  });
});

describe('missing reasons', () => {
  it('names an area outside the dataset not_covered ahead of any other reason', () => {
    const result = compare({
      areas: ['JOR'],
      candidates: new Map(),
      coveredAreas: COVERED,
      mode: { kind: 'period', period: '2025' },
    });
    expect(result.missing).toEqual([{ refArea: 'JOR', reason: 'not_covered' }]);
  });

  it('never claims not_covered when the structure is unknown', () => {
    const result = compare({ areas: ['JOR'], candidates: new Map() });
    expect(result.missing).toEqual([{ refArea: 'JOR', reason: 'no_value_in_window' }]);
  });
});

describe('ranking and sorting', () => {
  it.each([
    ['change_asc', ['USA', 'ABW', 'KEN', 'X01', 'JOR', 'X06']],
    ['change_desc', ['X01', 'ABW', 'KEN', 'USA', 'JOR', 'X06']],
  ] as const)('orders deltas under %s without changing country ranks', (sort, order) => {
    const rows = [
      raw('X06', '2024', 12),
      raw('JOR', '2024', 5),
      raw('X01', '2024', 10),
      raw('X01', '2023', 2),
      raw('KEN', '2024', 7),
      raw('KEN', '2023', 7),
      raw('ABW', '2024', 5),
      raw('ABW', '2023', 5),
      raw('USA', '2024', 3),
      raw('USA', '2023', 6),
    ];
    for (const sequence of [rows, rows.toReversed()]) {
      const result = compare({
        areas: ['X06', 'USA', 'X01', 'KEN', 'JOR', 'ABW'],
        candidates: candidatesOf(sequence),
        changeYears: 1,
        sort,
      });
      expect(result.entries.map(({ row }) => row.ref_area)).toEqual(order);
      expect(
        Object.fromEntries(
          result.entries.map((entry) => [entry.row.ref_area, toComparisonRow(entry).rank]),
        ),
      ).toEqual({
        KEN: 1,
        ABW: 2,
        JOR: 2,
        USA: 4,
        X01: null,
        X06: null,
      });
    }
  });

  it('ranks aggregates when the requested country has no value', () => {
    const result = compare({
      areas: ['KEN', 'X06', 'X01'],
      candidates: candidatesOf([raw('X01', '2024', 5), raw('X06', '2024', 6)]),
      sort: 'ref_area',
    });
    expect(result.entries.map(({ row, rank }) => [row.ref_area, rank])).toEqual([
      ['X01', 2],
      ['X06', 1],
    ]);
  });

  const tied = () =>
    candidatesOf([
      raw('KEN', '2024', 5),
      raw('ABW', '2024', 5),
      raw('USA', '2024', 3),
      raw('JOR', '2024', 7, 'BA:682'),
    ]);
  const areas = ['KEN', 'ABW', 'USA', 'JOR'];
  const order = (result: ReturnType<typeof compareAreas>) =>
    result.entries.map((entry) => `${entry.row.ref_area}#${entry.rank}`);

  it('ranks by value descending, ties sharing a rank and the next rank skipping', () => {
    expect(order(compare({ areas, candidates: tied(), sort: 'value_desc' }))).toEqual([
      'JOR#1',
      'ABW#2',
      'KEN#2',
      'USA#4',
    ]);
  });

  it('keeps the value ranks under value_asc, ties ordered by area code', () => {
    expect(order(compare({ areas, candidates: tied(), sort: 'value_asc' }))).toEqual([
      'USA#4',
      'ABW#2',
      'KEN#2',
      'JOR#1',
    ]);
  });

  it('keeps the value ranks under ref_area order', () => {
    expect(order(compare({ areas, candidates: tied(), sort: 'ref_area' }))).toEqual([
      'ABW#2',
      'JOR#1',
      'KEN#2',
      'USA#4',
    ]);
  });

  it('counts the distinct sources of the chosen values', () => {
    expect(compare({ areas, candidates: tied() }).distinctSources).toBe(2);
  });
});

describe('toComparisonRow', () => {
  it('fills every staged column, the change columns null when no change was asked', () => {
    const [entry] = compare({
      areas: ['USA'],
      candidates: candidatesOf([raw('USA', '2025', 4.282)]),
    }).entries;
    if (!entry) throw new Error('expected an entry');
    const row = toComparisonRow(entry);
    expect(Object.keys(row)).toEqual(COMPARISON_COLUMNS.map((column) => column.name));
    expect(row).toMatchObject({
      dataset_id: 'UNE_DEAP_SEX_AGE_RT_A',
      rank: 1,
      ref_area: 'USA',
      ref_area_kind: 'country',
      period: '2025',
      year: 2025,
      subperiod: null,
      value: 4.282,
      basis: 'reported',
      source: 'BA:453',
      source_label: 'LFS - Current Population Survey',
      change_from_period: null,
      change_from_value: null,
      change_delta: null,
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
    });
  });

  it('carries the change when one was computed', () => {
    const [entry] = compare({
      areas: ['X01'],
      candidates: candidatesOf([
        raw('X01', '2024', 4.883, 'XA:8405'),
        raw('X01', '2014', 5.956, 'XA:8405'),
      ]),
      changeYears: 10,
    }).entries;
    if (!entry) throw new Error('expected an entry');
    expect(toComparisonRow(entry)).toMatchObject({
      ref_area: 'X01',
      ref_area_kind: 'aggregate',
      basis: 'modelled_estimate',
      change_from_period: '2014',
      change_from_value: 5.956,
      change_delta: -1.073,
    });
  });

  it("carries the baseline's provenance as codes and labels, and the three flags", () => {
    const [entry] = compare({
      areas: ['USA'],
      candidates: candidatesOf([
        raw('USA', '2025', 4.282, 'BA:453', BREAK),
        raw('USA', '2015', 5.3, 'XA:2174', { obsStatus: 'U', notes: ['T2:85', 'R1:3513'] }),
      ]),
      changeYears: 10,
    }).entries;
    if (!entry) throw new Error('expected an entry');
    expect(toComparisonRow(entry)).toMatchObject({
      change_from_period: '2015',
      change_from_source: 'XA:2174',
      change_from_source_label: 'ILO - Modelled Estimates',
      change_from_basis: 'modelled_estimate',
      change_from_obs_status: 'U',
      change_from_obs_status_label: 'Unreliable',
      change_from_note_codes: 'T2:85;R1:3513',
      change_from_note_labels:
        'Age coverage - minimum age: 16 years old | Repository: ILO-STATISTICS - Micro data processing',
      change_source_changed: true,
      change_basis_changed: true,
      change_break_in_series: true,
    });
  });
});
