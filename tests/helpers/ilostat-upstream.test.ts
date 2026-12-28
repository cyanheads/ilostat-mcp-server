/**
 * @fileoverview Tests for the observation test infrastructure in
 * `ilostat-upstream.ts`: the catalog extras load into a snapshot, the
 * `/data/indicator` emulator filters a recorded CSV by exactly the URL the client
 * builds (a filter on an absent breakdown fails the request, and `id` splits on a
 * literal `+` only, a `%2B`-joined one answered `400`, as upstream does) and
 * emulates `latestyear`, the `/data/ref_area` emulator reproduces the recorded
 * latest-year and `classif1` captures from the recorded full history and bounds it
 * by `timefrom` and `timeto`, the
 * pull-based CSV body counts what was read and sees a cancel, and the in-memory
 * DuckDB canvas stages and queries rows without touching the network.
 * @module tests/helpers/ilostat-upstream.test
 */

import { createFetchMock, createMockContext } from '@cyanheads/mcp-ts-core/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { CatalogService } from '@/services/catalog/catalog-service.js';
import {
  type IndicatorDataParams,
  type RefAreaDataParams,
  RplumberClient,
} from '@/services/rplumber/rplumber-client.js';
import {
  catalogRoutes,
  clientOptions,
  FIXED_NOW,
  filterIndicatorCsv,
  filterRefAreaRows,
  fixtureText,
  INDICATOR_CSV,
  indicatorDataRoute,
  loadCatalogFixture,
  memoryCanvas,
  observationCatalogFixture,
  type RawRow,
  RPLUMBER_ORIGIN,
  refAreaRows,
  streamedCsv,
} from './ilostat-upstream.js';
import { guardNetwork } from './network-guard.js';

guardNetwork();

const urlBuilder = new RplumberClient(clientOptions(createFetchMock([]).fetch));
afterAll(() => urlBuilder.dispose());

/** The kept data lines, as `ref_area|sex|classif1|time`, for the URL the client builds from `params`. */
function kept(csv: string, params: Partial<IndicatorDataParams>) {
  const url = new URL(
    urlBuilder.indicatorDataUrl({ datasetIds: ['UNE_DEAP_SEX_AGE_RT_A'], ...params }),
  );
  const [, ...lines] = filterIndicatorCsv(fixtureText(csv), url).trimEnd().split('\n');
  return lines.map((line) => {
    const cells = line.split(',').map((cell) => cell.replaceAll('"', ''));
    return [cells[0], cells[3], cells[4], cells[5]].join('|');
  });
}

describe('observationCatalogFixture', () => {
  it('adds the headline datasets, modelled sources, and note codes to the recorded catalog', async () => {
    const http = createFetchMock(catalogRoutes(observationCatalogFixture()));
    const catalog = new CatalogService({
      rplumber: new RplumberClient(clientOptions(http.fetch)),
      refreshIntervalMs: 0,
      now: () => FIXED_NOW,
    });
    try {
      const snapshot = await catalog.ready(createMockContext());
      for (const id of ['EAP_2WAP_SEX_AGE_RT_A', 'EMP_2IFL_SEX_RT_A', 'SDG_0111_SEX_AGE_RT_A']) {
        expect(snapshot.datasets.has(id), id).toBe(true);
      }
      expect(snapshot.sources.get('XA:8405')?.label).toBe('ILO - Modelled Estimates');
      expect(snapshot.sources.get('BX:3465')?.label).toBe('HS - Continuous household survey');
      expect(snapshot.notes.get('T2:85')?.label).toBe('Age coverage - minimum age: 16 years old');
      expect(snapshot.notes.get('C6:1058')?.label).toBe('Nonstandard age group: Excluding age 15');
    } finally {
      catalog.dispose();
    }
  });

  it('leaves the recorded catalog the Wave 1 tests count untouched', () => {
    expect(loadCatalogFixture().indicatorToc).toHaveLength(13);
    expect(observationCatalogFixture().indicatorToc).toHaveLength(23);
  });

  it('serves the modelled profile captures from five years before the 2024 cutoff through it, and one at 2025', () => {
    const window = new Set(['2019', '2020', '2021', '2022', '2023', '2024']);
    for (const name of ['kenModelled', 'x01Modelled', 'chnModelled'] as const) {
      expect(new Set(refAreaRows(name).map((row) => row.time)), name).toEqual(window);
    }
    expect(new Set(refAreaRows('kenModelled2025').map((row) => row.time))).toEqual(
      new Set(['2025']),
    );
  });
});

describe('filterIndicatorCsv', () => {
  it('filters by ref_area, sex, classif1, and +-joined periods, as the client sends them', () => {
    expect(
      kept(INDICATOR_CSV.uneDeap, {
        refAreas: ['USA'],
        sex: ['SEX_F'],
        classif1: ['AGE_YTHADULT_Y15-24'],
        time: ['2023', '2025'],
      }),
    ).toEqual(['USA|SEX_F|AGE_YTHADULT_Y15-24|2025', 'USA|SEX_F|AGE_YTHADULT_Y15-24|2023']);
  });

  it('bounds by timefrom and timeto years', () => {
    expect(
      kept(INDICATOR_CSV.uneDeap, { refAreas: ['KEN', 'X01'], timeFrom: 2016, timeTo: 2019 }),
    ).toEqual([
      'KEN|SEX_T|AGE_YTHADULT_YGE15|2019',
      'KEN|SEX_T|AGE_YTHADULT_YGE15|2016',
      'X01|SEX_T|AGE_YTHADULT_YGE15|2019',
      'X01|SEX_T|AGE_YTHADULT_YGE15|2018',
      'X01|SEX_T|AGE_YTHADULT_YGE15|2017',
      'X01|SEX_T|AGE_YTHADULT_YGE15|2016',
    ]);
  });

  it('selects only the requested dataset from a union', () => {
    expect(kept(INDICATOR_CSV.multiDatasetUnion, { datasetIds: ['LAP_2GDP_NOC_RT_A'] })).toEqual([
      'KEN|||2020',
    ]);
    expect(
      kept(INDICATOR_CSV.multiDatasetUnion, { datasetIds: ['UNE_2EAP_SEX_AGE_RT_A'] }),
    ).toHaveLength(3);
  });

  it('answers a request nothing matches with the header row alone, BOM kept', () => {
    const url = new URL(
      urlBuilder.indicatorDataUrl({ datasetIds: ['UNE_DEAP_SEX_AGE_RT_A'], refAreas: ['JOR'] }),
    );
    const body = filterIndicatorCsv(fixtureText(INDICATOR_CSV.uneDeap), url);
    expect(body.startsWith('﻿"ref_area"')).toBe(true);
    expect(body.trimEnd().split('\n')).toHaveLength(1);
  });

  it('applies latestyear=TRUE per area and indicator, dropping the youth series that ends earlier, as the recorded CHN capture does', () => {
    const url = new URL(
      urlBuilder.indicatorDataUrl({
        datasetIds: ['UNE_DEAP_SEX_AGE_RT_A'],
        refAreas: ['CHN'],
        sex: ['SEX_T'],
        classif1: ['AGE_YTHADULT_Y15-24', 'AGE_YTHADULT_YGE15'],
        latestOnly: true,
      }),
    );
    expect(filterIndicatorCsv(fixtureText(INDICATOR_CSV.chnUneDeap), url)).toBe(
      fixtureText(INDICATOR_CSV.chnLatestTwoSlices),
    );
  });
});

describe('filterRefAreaRows', () => {
  const REPORTED = [
    'EAP_DWAP_SEX_AGE_RT',
    'EMP_DWAP_SEX_AGE_RT',
    'UNE_DEAP_SEX_AGE_RT',
    'EIP_NEET_SEX_RT',
    'EMP_NIFL_SEX_RT',
    'EMP_TEMP_SEX_AGE_NB',
  ];
  const filtered = (params: Partial<RefAreaDataParams>) =>
    filterRefAreaRows(
      refAreaRows('chnReported'),
      new URL(urlBuilder.refAreaDataUrl({ area: 'CHN', indicators: REPORTED, ...params })),
    );
  const sorted = (rows: RawRow[]) => rows.map((row) => JSON.stringify(row)).sort();

  it('reproduces the recorded latestyear capture from the recorded full history', () => {
    // the client never sends latestyear here, so the request is built by hand
    const url = new URL(
      `${RPLUMBER_ORIGIN}/data/ref_area?id=CHN_A&indicator=${REPORTED.join('+')}&latestyear=TRUE&format=.json`,
    );
    expect(sorted(filterRefAreaRows(refAreaRows('chnReported'), url))).toEqual(
      sorted(refAreaRows('chnReportedLatest')),
    );
  });

  it('bounds by timefrom and timeto years, both inclusive', () => {
    const rows = filtered({ timeFrom: 2019, timeTo: 2021 });
    expect(rows).toHaveLength(13);
    expect(new Set(rows.map((row) => row.time))).toEqual(new Set(['2019', '2020', '2021']));
    const youth = rows.filter(
      (row) =>
        row.indicator === 'UNE_DEAP_SEX_AGE_RT' &&
        row.sex === 'SEX_T' &&
        row.classif1 === 'AGE_YTHADULT_Y15-24',
    );
    expect(youth.map((row) => [row.time, row.obs_value])).toEqual([
      ['2021', 14.25],
      ['2020', 14.19],
      ['2019', 11.83],
    ]);
    // each bound alone: the history starts in 1952 and ends in 2023, two rows at each end
    expect(filtered({ timeFrom: 2023 }).map((row) => row.time)).toEqual(['2023', '2023']);
    expect(filtered({ timeTo: 1952 }).map((row) => row.time)).toEqual(['1952', '1952']);
  });

  it('drops the indicators without classif1 under a classif1 filter, as the recorded capture does', () => {
    expect(sorted(filtered({ classif1: ['AGE_YTHADULT_YGE15', 'AGE_YTHADULT_Y15-24'] }))).toEqual(
      sorted(refAreaRows('chnReportedClassif1')),
    );
  });

  it('keeps only the requested indicators', () => {
    const rows = filtered({ indicators: ['EIP_NEET_SEX_RT', 'EMP_NIFL_SEX_RT'] });
    expect(rows.map((row) => [row.indicator, row.sex, row.time])).toEqual([
      ['EIP_NEET_SEX_RT', 'SEX_T', '2000'],
      ['EIP_NEET_SEX_RT', 'SEX_M', '2000'],
      ['EIP_NEET_SEX_RT', 'SEX_F', '2000'],
    ]);
  });
});

describe('indicatorDataRoute', () => {
  const { fetch } = createFetchMock([
    indicatorDataRoute(fixtureText(INDICATOR_CSV.multiDatasetUnion)),
  ]);
  const ask = (search: string) => fetch(`${RPLUMBER_ORIGIN}/data/indicator${search}`);

  it('splits id on a literal + only, answering a %2B-joined id with the invalid-dataset 400, as upstream does', async () => {
    const both = await ask('?id=LAP_2GDP_NOC_RT_A+UNE_2EAP_SEX_AGE_RT_A&ref_area=KEN');
    expect(both.status).toBe(200);
    expect((await both.text()).trimEnd().split('\n')).toHaveLength(5);

    const joined = await ask('?id=LAP_2GDP_NOC_RT_A%2BUNE_2EAP_SEX_AGE_RT_A&ref_area=KEN');
    expect(joined.status).toBe(400);
    expect(await joined.json()).toMatchObject({
      error: 'deprecated or invalid dataset id=LAP_2GDP_NOC_RT_A+UNE_2EAP_SEX_AGE_RT_A',
    });
  });

  it.each(['sex=SEX_T', 'classif1=AGE_YTHADULT_YGE15', 'classif2=GEO_COV_NAT'])(
    'fails the whole request for an absent slot (%s)',
    async (filter) => {
      const result = await ask(`?id=UNE_2EAP_SEX_AGE_RT_A+LAP_2GDP_NOC_RT_A&${filter}`);
      expect(result.status).toBe(500);
      expect(await result.json()).toEqual({ error: 'Internal processing error' });
    },
  );

  it('splits every other list on a literal + or a %2B alike', async () => {
    for (const sex of ['SEX_T+SEX_F', 'SEX_T%2BSEX_F']) {
      const body = await (await ask(`?id=UNE_2EAP_SEX_AGE_RT_A&sex=${sex}`)).text();
      expect(body.trimEnd().split('\n'), sex).toHaveLength(3);
    }
  });
});

describe('streamedCsv', () => {
  it('produces rows only as they are read, and records a cancel', async () => {
    const stream = streamedCsv('"ref_area","time"', 10_000, (index) => `"USA","${index}"`, 50);
    const reader = stream.response().body?.getReader();
    if (!reader) throw new Error('expected a body');
    const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

    const header = await reader.read();
    expect(decoder.decode(header.value)).toBe('﻿"ref_area","time"\n');
    expect(stream.pulled).toBe(0);

    const first = await reader.read();
    expect(decoder.decode(first.value).split('\n')[0]).toBe('"USA","0"');
    expect(stream.pulled).toBe(50);

    await reader.cancel();
    expect(stream.cancelled).toBe(true);
    expect(stream.pulled).toBe(50);
  });
});

describe('memoryCanvas', () => {
  it('stages rows under an explicit schema and queries them, offline', async () => {
    const canvas = memoryCanvas();
    const context = createMockContext({ tenantId: 'canvas-test' });
    try {
      const instance = await canvas.acquire(undefined, context);
      const registered = await instance.registerTable(
        'df_probe',
        [
          { ref_area: 'USA', value: 4 },
          { ref_area: 'KEN', value: 5.585 },
        ],
        {
          schema: [
            { name: 'ref_area', type: 'VARCHAR' },
            { name: 'value', type: 'DOUBLE' },
          ],
        },
      );
      expect(registered.rowCount).toBe(2);
      const result = await instance.query('SELECT sum(value) AS total FROM df_probe');
      expect(result.rows).toEqual([{ total: 9.585 }]);
    } finally {
      await canvas.shutdown(context);
    }
  });
});
