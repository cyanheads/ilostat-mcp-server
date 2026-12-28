/**
 * @fileoverview Tests for `ilostat_get_country_profile` against the recorded
 * catalog and `/data/ref_area` JSON captures (rplumber fetch seam, filtered by the
 * upstream emulator): the three parallel calls for a country and the single
 * modelled call for an aggregate, the exact URLs (bare indicator codes, the
 * frequency riding on `id`, the reported full history split by `classif1`, the years
 * from five years before the earliest cutoff through the latest on the modelled call, never `latestyear`), each slice at its
 * own latest year (CHN youth unemployment, CHN's female values, working poverty by
 * sex a year behind its total) whatever the row order, a modelled slice older than
 * the window, the local sex slice served from one cached
 * response set, the reported-missing notice and its no-model tail, headlines whose
 * dataset left the catalog (one, and all of them), a failed reported call failing the profile, modelled
 * rows past the cutoff excluded, every declared error reason, and both
 * consumption paths (`structuredContent` and `content[]`).
 * @module tests/tools/get-country-profile.tool.test
 */

import { JsonRpcErrorCode, type McpError } from '@cyanheads/mcp-ts-core/errors';
import {
  createMockContext,
  type FetchMockRoute,
  getEnrichment,
  runToolContract,
} from '@cyanheads/mcp-ts-core/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { getCountryProfileTool } from '@/mcp-server/tools/definitions/get-country-profile.tool.js';
import { disposeIlostatServices } from '@/services/ilostat-services.js';
import {
  CATALOG_UNAVAILABLE_RECOVERY,
  type CatalogFixture,
  callUrls,
  challengePage,
  filterRefAreaRows,
  isRefAreaData,
  isRplumber,
  observationCatalogFixture,
  type RawRow,
  refAreaRows,
  rplumberBody,
  tooManyRequests,
  upstreamParams,
  type WireOptions,
  wireServices,
} from '../helpers/ilostat-upstream.js';
import { guardNetwork } from '../helpers/network-guard.js';

guardNetwork();

afterEach(() => {
  disposeIlostatServices();
});

type Args = Parameters<typeof getCountryProfileTool.input.parse>[0];
type Output = Awaited<ReturnType<typeof getCountryProfileTool.handler>>;
type ContractResult = Awaited<ReturnType<typeof runToolContract>>;

const ATTRIBUTION =
  'Source: ILOSTAT, International Labour Organization (CC BY 4.0) — https://ilostat.ilo.org';
const UPSTREAM_BUSY_RECOVERY =
  'The ILOSTAT API is throttling this server; wait the retry-after interval in the error data, then call again with the same arguments.';
const UNKNOWN_AREA_RECOVERY =
  'Call ilostat_list_reference with topic ref_areas and a name filter to find the ISO3 or X-coded area code.';

/** The reported indicators with a headline age code, and the sex-only ones. */
const AGED_CODES = [
  'EAP_DWAP_SEX_AGE_RT',
  'EMP_DWAP_SEX_AGE_RT',
  'UNE_DEAP_SEX_AGE_RT',
  'EMP_TEMP_SEX_AGE_NB',
];
const PLAIN_CODES = ['EIP_NEET_SEX_RT', 'EMP_NIFL_SEX_RT'];
const MODELLED_CODES = [
  'EAP_2WAP_SEX_AGE_RT',
  'EMP_2WAP_SEX_AGE_RT',
  'UNE_2EAP_SEX_AGE_RT',
  'EIP_2EET_SEX_RT',
  'EMP_2IFL_SEX_RT',
  'EMP_2EMP_SEX_AGE_NB',
  'LAP_2GDP_NOC_RT',
  'SDG_0111_SEX_AGE_RT',
];
const ALL_KEYS = [
  'labour_force_participation_rate',
  'employment_to_population_ratio',
  'unemployment_rate',
  'youth_unemployment_rate',
  'youth_neet_rate',
  'informal_employment_rate',
  'employment',
  'labour_income_share',
  'working_poverty_rate',
];

type Body = RawRow[] | (() => Response | Promise<Response>);

/** Row orders a recorded capture is served in, for the latest-period picks. */
const ORDERS = ['recorded', 'reversed'] as const;

/**
 * `/data/ref_area`: the modelled call (the one carrying `timeto`) and the reported
 * calls answered from their own bodies, a recorded body filtered by the request as
 * upstream filters it (`filterRefAreaRows`). A call with no body configured fails the test.
 */
function refAreaRoute(bodies: { modelled: Body; reported?: Body }): FetchMockRoute {
  return {
    method: 'GET',
    match: (request) => isRefAreaData(request),
    respond: (request) => {
      const url = new URL(request.url);
      const body = url.searchParams.has('timeto') ? bodies.modelled : bodies.reported;
      if (body === undefined) throw new Error(`Unexpected /data/ref_area call: ${request.url}`);
      return typeof body === 'function' ? body() : rplumberBody(filterRefAreaRows(body, url));
    },
  };
}

/** KEN's recorded reported and modelled captures. */
const KEN_ROUTE = refAreaRoute({
  reported: refAreaRows('kenReported'),
  modelled: refAreaRows('kenModelled'),
});

function wire(options: WireOptions = {}) {
  return wireServices({
    ...options,
    fixture: options.fixture ?? observationCatalogFixture(),
    routes: options.routes ?? [KEN_ROUTE],
  });
}

async function profile(args: Args) {
  const ctx = createMockContext({ errors: getCountryProfileTool.errors });
  const result = await getCountryProfileTool.handler(getCountryProfileTool.input.parse(args), ctx);
  return { result, enrichment: getEnrichment(ctx) };
}

async function failure(args: Args): Promise<McpError> {
  try {
    await getCountryProfileTool.handler(
      getCountryProfileTool.input.parse(args),
      createMockContext({ errors: getCountryProfileTool.errors }),
    );
  } catch (error) {
    return error as McpError;
  }
  throw new Error('expected the handler to fail');
}

function render(result: Output): string {
  return (getCountryProfileTool.format?.(result) ?? [])
    .map((block) => (block.type === 'text' ? block.text : ''))
    .join('\n');
}

function contentText(result: ContractResult): string {
  return result.content.map((block) => (block.type === 'text' ? block.text : '')).join('\n');
}

/** The `/data/ref_area` calls sent, as their query parameters, read as upstream reads them. */
const refAreaCalls = (wired: ReturnType<typeof wire>) =>
  callUrls(wired.http, isRefAreaData).map((url) => Object.fromEntries(upstreamParams(url)));

const R1_3513 = { code: 'R1:3513', label: 'Repository: ILO-STATISTICS - Micro data processing' };

function reported(dataset_id: string, value: number, period = '2021') {
  return {
    dataset_id,
    period,
    value,
    source: 'BX:3465',
    source_label: 'HS - Continuous household survey',
    notes: [R1_3513],
  };
}

function modelled(
  dataset_id: string,
  value: number,
  status: Record<string, string> = {},
  period = '2024',
) {
  return {
    dataset_id,
    period,
    value,
    basis: 'modelled_estimate',
    ...status,
    edition: 'Nov. 2025',
  };
}

const KEN_AREA = {
  code: 'KEN',
  label: 'Kenya',
  kind: 'country',
  income_group: { code: 'X03', label: 'Lower-middle income' },
  region: { code: 'X06', label: 'Africa' },
  subregion: { code: 'X13', label: 'Sub-Saharan Africa' },
};

const REPORTED_MISSING_NOTICE =
  'No reported value exists for labour_income_share, working_poverty_rate; the modelled estimates shown for them are ILO model output, not national observations.';
/** Working poverty without a modelled estimate: the model sentence names labour income share alone. */
const WORKING_POVERTY_UNMODELLED_NOTICE =
  'No reported value exists for labour_income_share, working_poverty_rate; the modelled estimate shown for labour_income_share is ILO model output, not a national observation. working_poverty_rate has no modelled estimate either.';

/**
 * KEN's modelled capture with working poverty's `SEX_M` slice moved six years back
 * (2013–2017), so its newest row predates the modelled call's window (2019–2024).
 */
const KEN_MODELLED_MALE_POVERTY_BEFORE_WINDOW = refAreaRows('kenModelled').map((row) =>
  row.indicator === 'SDG_0111_SEX_AGE_RT' && row.sex === 'SEX_M'
    ? { ...row, time: String(Number(row.time) - 6) }
    : row,
);

describe('country', () => {
  it.each(ORDERS)('uses each edition’s cutoff within one request (%s)', async (order) => {
    const fixture = observationCatalogFixture();
    const employment = fixture.indicatorToc.find((row) => row.id === 'EMP_2EMP_SEX_AGE_NB_A');
    if (!employment) throw new Error('Missing employment fixture');
    employment['indicator.label'] =
      'Employment by sex and age -- ILO modelled estimates, Nov. 2026 (thousands)';
    const rows = [...refAreaRows('kenModelled'), ...refAreaRows('kenModelled2025')];
    const wired = wire({
      fixture,
      routes: [
        refAreaRoute({
          reported: refAreaRows('kenReported'),
          modelled: order === 'recorded' ? rows : rows.toReversed(),
        }),
      ],
    });
    const result = await runToolContract(getCountryProfileTool, { ref_area: 'KEN' });
    expect(refAreaCalls(wired).filter((call) => call.timeto)).toEqual([
      expect.objectContaining({ timefrom: '2019', timeto: '2025' }),
    ]);
    expect(result.structuredContent).toMatchObject({
      modelled_cutoff_year: 2025,
      indicators: expect.arrayContaining([
        expect.objectContaining({
          key: 'employment',
          modelled: expect.objectContaining({
            period: '2025',
            value: 23365.248,
            edition: 'Nov. 2026',
          }),
        }),
        expect.objectContaining({
          key: 'labour_income_share',
          modelled: expect.objectContaining({ period: '2024', value: 33.319 }),
        }),
      ]),
    });
    const text = contentText(result);
    expect(text).toContain('23365.248 (2025, modelled_estimate');
    expect(text).toContain('33.319 (2024, modelled_estimate');
    expect(text).toContain('Modelled values through 2025');
    expect(text).toContain('older editions');
  });

  it('pairs the latest reported and modelled value per headline, never filling one from the other', async () => {
    const wired = wire();
    const { result, enrichment } = await profile({ ref_area: 'KEN' });
    expect(result).toEqual({
      ref_area: KEN_AREA,
      sex: 'SEX_T',
      indicators: [
        {
          key: 'labour_force_participation_rate',
          label: 'Labour force participation rate, 15+',
          unit: '%',
          reported: reported('EAP_DWAP_SEX_AGE_RT_A', 68.698),
          modelled: modelled('EAP_2WAP_SEX_AGE_RT_A', 67.418),
        },
        {
          key: 'employment_to_population_ratio',
          label: 'Employment-to-population ratio, 15+',
          unit: '%',
          reported: reported('EMP_DWAP_SEX_AGE_RT_A', 64.861),
          modelled: modelled('EMP_2WAP_SEX_AGE_RT_A', 63.719),
        },
        {
          key: 'unemployment_rate',
          label: 'Unemployment rate, 15+',
          unit: '%',
          // the 25+ rows in the same captures are never picked
          reported: reported('UNE_DEAP_SEX_AGE_RT_A', 5.585),
          modelled: modelled('UNE_2EAP_SEX_AGE_RT_A', 5.487),
        },
        {
          key: 'youth_unemployment_rate',
          label: 'Unemployment rate, 15–24',
          unit: '%',
          reported: reported('UNE_DEAP_SEX_AGE_RT_A', 12.335),
          modelled: modelled('UNE_2EAP_SEX_AGE_RT_A', 15.477),
        },
        {
          key: 'youth_neet_rate',
          label: 'Youth NEET rate',
          unit: '%',
          reported: reported('EIP_NEET_SEX_RT_A', 18.503),
          modelled: modelled('EIP_2EET_SEX_RT_A', 19.435),
        },
        {
          key: 'informal_employment_rate',
          label: 'Informal employment rate',
          unit: '%',
          // no modelled informality estimate exists for KEN
          reported: reported('EMP_NIFL_SEX_RT_A', 86.489, '2019'),
        },
        {
          key: 'employment',
          label: 'Employment, 15+',
          unit: 'thousands',
          reported: reported('EMP_TEMP_SEX_AGE_NB_A', 19575.268),
          modelled: modelled('EMP_2EMP_SEX_AGE_NB_A', 22712.782),
        },
        {
          key: 'labour_income_share',
          label: 'Labour income share of GDP',
          unit: '%',
          modelled: modelled('LAP_2GDP_NOC_RT_A', 33.319),
        },
        {
          key: 'working_poverty_rate',
          label: 'Working poverty rate, 15+',
          unit: '%',
          modelled: modelled('SDG_0111_SEX_AGE_RT_A', 34.025, {
            obs_status: 'A',
            obs_status_label: 'Adjusted',
          }),
        },
      ],
      reported_missing: ['labour_income_share', 'working_poverty_rate'],
      modelled_cutoff_year: 2024,
      catalog_as_of: '2026-09-26T12:00:00.000Z',
      attribution: ATTRIBUTION,
    });
    expect(enrichment).toEqual({ notice: REPORTED_MISSING_NOTICE });
    expect(refAreaCalls(wired)).toHaveLength(3);
  });

  it('sends bare indicator codes, the frequency on id, full reported history in two calls, and the years from five before the cutoff through it on the modelled call only', async () => {
    const wired = wire();
    await profile({ ref_area: 'ken' });
    const calls = refAreaCalls(wired);
    const reportedCalls = calls.filter((params) => !('timeto' in params));
    const modelledCall = calls.find((params) => 'timeto' in params);
    // classif1 on /data/ref_area drops indicators without one, so the sex-only pair goes alone
    expect(reportedCalls).toEqual([
      {
        id: 'KEN_A',
        indicator: AGED_CODES.join('+'),
        classif1: 'AGE_YTHADULT_YGE15+AGE_YTHADULT_Y15-24',
        format: '.json',
      },
      { id: 'KEN_A', indicator: PLAIN_CODES.join('+'), format: '.json' },
    ]);
    // latestyear would give every slice of an indicator its newest year
    expect(modelledCall).toEqual({
      id: 'KEN_A',
      indicator: MODELLED_CODES.join('+'),
      timefrom: '2019',
      timeto: '2024',
      format: '.json',
    });
    // upstream answers a suffixed dataset ID with an empty array, so none is ever sent
    for (const params of calls) {
      for (const code of params.indicator?.split('+') ?? []) {
        expect(code).not.toMatch(/_[AQM]$/);
      }
    }
    // the codes are joined by a literal +, the separator upstream splits on
    expect(
      callUrls(wired.http, isRefAreaData)
        .map((url) => url.search)
        .sort(),
    ).toEqual(
      [
        `?id=KEN_A&indicator=${MODELLED_CODES.join('+')}&timefrom=2019&timeto=2024&format=.json`,
        `?id=KEN_A&indicator=${AGED_CODES.join('+')}&classif1=AGE_YTHADULT_YGE15+AGE_YTHADULT_Y15-24&format=.json`,
        `?id=KEN_A&indicator=${PLAIN_CODES.join('+')}&format=.json`,
      ].sort(),
    );
  });

  it('sends the reported and modelled calls in parallel', async () => {
    let arrived = 0;
    let releaseAll: () => void = () => undefined;
    const all = new Promise<void>((resolve) => {
      releaseAll = resolve;
    });
    const barrier: FetchMockRoute = {
      method: 'GET',
      match: (request) => isRefAreaData(request),
      respond: async (request) => {
        arrived += 1;
        if (arrived === 3) releaseAll();
        // sequential calls would hold the first one here until the header timeout
        await all;
        const url = new URL(request.url);
        return rplumberBody(
          filterRefAreaRows(
            refAreaRows(url.searchParams.has('timeto') ? 'kenModelled' : 'kenReported'),
            url,
          ),
        );
      },
    };
    wire({ routes: [barrier] });
    const { result } = await profile({ ref_area: 'KEN' });
    expect(arrived).toBe(3);
    expect(result.reported_missing).toEqual(['labour_income_share', 'working_poverty_rate']);
  });

  it('slices sex locally: one cached response set serves SEX_M and SEX_F, sexless rows unaffected', async () => {
    const wired = wire();
    await profile({ ref_area: 'KEN' });
    const male = await profile({ ref_area: 'KEN', sex: 'm' });
    const female = await profile({ ref_area: 'KEN', sex: 'female' });
    expect(refAreaCalls(wired)).toHaveLength(3);

    const valuesOf = (result: Output, key: string) => {
      const entry = result.indicators.find((indicator) => indicator.key === key);
      return [entry?.reported?.value, entry?.modelled?.value];
    };
    expect(male.result.sex).toBe('SEX_M');
    expect(valuesOf(male.result, 'unemployment_rate')).toEqual([3.831, 4.197]);
    expect(valuesOf(female.result, 'unemployment_rate')).toEqual([7.405, 6.921]);
    expect(valuesOf(male.result, 'labour_income_share')).toEqual([undefined, 33.319]);
    expect(male.enrichment.notice).toBe(REPORTED_MISSING_NOTICE);
    expect(female.enrichment.notice).toBe(REPORTED_MISSING_NOTICE);
  });

  describe('a modelled slice that ends before its indicator’s (working poverty by sex, a year behind SEX_T)', () => {
    /**
     * The recorded modelled capture as recorded (newest first) or reversed: a pick
     * that keeps the first or the last row it meets fails one of the two orders.
     */
    function kenWire(order: (typeof ORDERS)[number]) {
      const capture = refAreaRows('kenModelled');
      return wire({
        routes: [
          refAreaRoute({
            reported: refAreaRows('kenReported'),
            modelled: order === 'reversed' ? capture.toReversed() : capture,
          }),
        ],
      });
    }
    const modelledOf = (result: Output) =>
      Object.fromEntries(
        result.indicators.map((entry) => [
          entry.key,
          entry.modelled && [entry.modelled.period, entry.modelled.value],
        ]),
      );

    it.each(ORDERS)(
      'takes each sex slice at its own latest modelled year, rows %s',
      async (order) => {
        const wired = kenWire(order);
        const total = await profile({ ref_area: 'KEN' });
        const male = await profile({ ref_area: 'KEN', sex: 'SEX_M' });
        const female = await profile({ ref_area: 'KEN', sex: 'SEX_F' });
        expect(modelledOf(total.result)).toEqual({
          labour_force_participation_rate: ['2024', 67.418],
          employment_to_population_ratio: ['2024', 63.719],
          unemployment_rate: ['2024', 5.487],
          youth_unemployment_rate: ['2024', 15.477],
          youth_neet_rate: ['2024', 19.435],
          informal_employment_rate: undefined,
          employment: ['2024', 22712.782],
          labour_income_share: ['2024', 33.319],
          working_poverty_rate: ['2024', 34.025],
        });
        expect(modelledOf(male.result)).toEqual({
          labour_force_participation_rate: ['2024', 71.94],
          employment_to_population_ratio: ['2024', 68.92],
          unemployment_rate: ['2024', 4.197],
          youth_unemployment_rate: ['2024', 11.787],
          youth_neet_rate: ['2024', 13.193],
          informal_employment_rate: undefined,
          employment: ['2024', 12123.496],
          labour_income_share: ['2024', 33.319],
          working_poverty_rate: ['2023', 32.793],
        });
        expect(modelledOf(female.result)).toEqual({
          labour_force_participation_rate: ['2024', 63.012],
          employment_to_population_ratio: ['2024', 58.651],
          unemployment_rate: ['2024', 6.921],
          youth_unemployment_rate: ['2024', 19.604],
          youth_neet_rate: ['2024', 25.597],
          informal_employment_rate: undefined,
          employment: ['2024', 10589.286],
          labour_income_share: ['2024', 33.319],
          working_poverty_rate: ['2023', 38.353],
        });
        expect(
          female.result.indicators.find((entry) => entry.key === 'working_poverty_rate')?.modelled,
        ).toEqual(
          modelled(
            'SDG_0111_SEX_AGE_RT_A',
            38.353,
            { obs_status: 'A', obs_status_label: 'Adjusted' },
            '2023',
          ),
        );
        // three calls served every sex
        expect(refAreaCalls(wired)).toHaveLength(3);
      },
    );

    it('shows the 2023 value on both surfaces', async () => {
      kenWire('recorded');
      const result = await runToolContract(getCountryProfileTool, { ref_area: 'KEN', sex: 'M' });
      expect(result.isError).toBeFalsy();
      const structured = result.structuredContent as Output & { notice?: string };
      expect(
        structured.indicators.find((entry) => entry.key === 'working_poverty_rate')?.modelled,
      ).toMatchObject({ period: '2023', value: 32.793, basis: 'modelled_estimate' });
      expect(structured.notice).toBe(REPORTED_MISSING_NOTICE);
      const text = contentText(result);
      expect(text).toContain(
        '| Working poverty rate, 15+ (working_poverty_rate) | — | 32.793 (2023, modelled_estimate, A Adjusted) | % |',
      );
      expect(text).toContain(REPORTED_MISSING_NOTICE);
    });

    it('reports no modelled value for a slice whose newest row predates the window', async () => {
      wire({
        routes: [
          refAreaRoute({
            reported: refAreaRows('kenReported'),
            modelled: KEN_MODELLED_MALE_POVERTY_BEFORE_WINDOW,
          }),
        ],
      });
      const male = await profile({ ref_area: 'KEN', sex: 'SEX_M' });
      const female = await profile({ ref_area: 'KEN', sex: 'SEX_F' });
      expect(modelledOf(male.result).working_poverty_rate).toBeUndefined();
      expect(male.enrichment.notice).toBe(WORKING_POVERTY_UNMODELLED_NOTICE);
      expect(modelledOf(female.result).working_poverty_rate).toEqual(['2023', 38.353]);
    });
  });

  describe('a slice whose data ends before its indicator’s (CHN, recorded full history)', () => {
    /**
     * The observation catalog plus an annual ToC row for CHN (its counts are not under
     * test), with the recorded history served as recorded (newest first) or reversed:
     * a pick that keeps the first or the last row it meets fails one of the two orders.
     */
    function chnWire(order: (typeof ORDERS)[number] = 'recorded') {
      const history = refAreaRows('chnReported');
      const route = refAreaRoute({
        reported: order === 'reversed' ? history.toReversed() : history,
        modelled: refAreaRows('chnModelled'),
      });
      const fixture = observationCatalogFixture();
      fixture.refAreaToc.push({
        id: 'CHN_A',
        ref_area: 'CHN',
        'ref_area.label': 'China',
        freq: 'A',
        'freq.label': 'Annual',
        'data.start': 1952,
        'data.end': 2030,
        'last.update': '16/09/2026 07:30:24',
        'n.records': 100_000,
        'n.records.all': 100_000,
        'n.indicator': 300,
      });
      return wire({ fixture, routes: [route] });
    }
    const reportedOf = (result: Output) =>
      Object.fromEntries(
        result.indicators.map((entry) => [
          entry.key,
          entry.reported && [entry.reported.period, entry.reported.value, entry.reported.source],
        ]),
      );

    it.each(ORDERS)(
      'reports youth unemployment at its own latest year, 14.25 in 2021, beside 15+ at 2022, rows %s',
      async (order) => {
        chnWire(order);
        const { result } = await profile({ ref_area: 'CHN' });
        expect(reportedOf(result)).toEqual({
          labour_force_participation_rate: ['2018', 70.255, 'EA:995'],
          employment_to_population_ratio: ['2019', 67.35, 'EA:995'],
          unemployment_rate: ['2022', 4.569, 'BA:16044'],
          youth_unemployment_rate: ['2021', 14.25, 'BA:16044'],
          youth_neet_rate: ['2000', 12.688, 'AA:992'],
          informal_employment_rate: undefined,
          employment: ['2023', 740410, 'BA:16044'],
          labour_income_share: undefined,
          working_poverty_rate: undefined,
        });
        expect(
          result.indicators.find((entry) => entry.key === 'youth_unemployment_rate'),
        ).toMatchObject({
          reported: {
            dataset_id: 'UNE_DEAP_SEX_AGE_RT_A',
            source_label: 'LFS - National Labour Survey',
          },
        });
        expect(result.reported_missing).toEqual([
          'informal_employment_rate',
          'labour_income_share',
          'working_poverty_rate',
        ]);
      },
    );

    it.each(ORDERS)(
      'reports the latest female values from the same cached responses, rows %s',
      async (order) => {
        const wired = chnWire(order);
        await profile({ ref_area: 'CHN' });
        const { result } = await profile({ ref_area: 'CHN', sex: 'SEX_F' });
        expect(reportedOf(result)).toEqual({
          labour_force_participation_rate: ['2010', 63.727, 'AA:992'],
          employment_to_population_ratio: ['2000', 65.295, 'AA:992'],
          unemployment_rate: ['2000', 3.841, 'AA:992'],
          youth_unemployment_rate: ['2000', 8.611, 'AA:992'],
          youth_neet_rate: ['2000', 14.492, 'AA:992'],
          informal_employment_rate: undefined,
          employment: ['2000', 291261, 'AA:992'],
          labour_income_share: undefined,
          working_poverty_rate: undefined,
        });
        expect(result.reported_missing).toEqual([
          'informal_employment_rate',
          'labour_income_share',
          'working_poverty_rate',
        ]);
        // three calls served both sexes
        expect(refAreaCalls(wired)).toHaveLength(3);
      },
    );

    it('shows the youth value on both surfaces', async () => {
      chnWire();
      const result = await runToolContract(getCountryProfileTool, { ref_area: 'CHN' });
      expect(result.isError).toBeFalsy();
      const structured = result.structuredContent as Output;
      expect(structured.reported_missing).not.toContain('youth_unemployment_rate');
      expect(contentText(result)).toContain(
        '| Unemployment rate, 15–24 (youth_unemployment_rate) | 14.25 (2021) |',
      );
    });
  });

  it('reads a blank or omitted sex as SEX_T', async () => {
    wire();
    for (const sex of ['', '   ', undefined]) {
      const { result } = await profile({ ref_area: 'KEN', ...(sex === undefined ? {} : { sex }) });
      expect(result.sex).toBe('SEX_T');
    }
  });

  it('excludes modelled rows past the cutoff, leaving the modelled slot empty', async () => {
    wire({
      routes: [
        refAreaRoute({
          reported: refAreaRows('kenReported'),
          /**
           * Every row 2025, a projection under Nov. 2025, served past the request's
           * timeto as an upstream ignoring it would: the service's own cutoff check
           * is what excludes them.
           */
          modelled: () => rplumberBody(refAreaRows('kenModelled2025')),
        }),
      ],
    });
    const { result, enrichment } = await profile({ ref_area: 'KEN' });
    expect(result.indicators.every((entry) => entry.modelled === undefined)).toBe(true);
    expect(result.indicators.find((entry) => entry.key === 'unemployment_rate')?.reported).toEqual(
      reported('UNE_DEAP_SEX_AGE_RT_A', 5.585),
    );
    // Neither missing key has a modelled estimate, so no sentence calls one model output
    expect(enrichment.notice).toBe(
      'No reported value exists for labour_income_share, working_poverty_rate, and none has an ILO modelled estimate either.',
    );
  });

  it('words the notice for a single missing key with a modelled estimate, for every sex', async () => {
    const fixture: CatalogFixture = observationCatalogFixture();
    // labour income share leaves the catalog, so working poverty is the only key without a reported value
    fixture.indicatorToc = fixture.indicatorToc.filter((row) => row.id !== 'LAP_2GDP_NOC_RT_A');
    wire({ fixture });
    const total = await profile({ ref_area: 'KEN' });
    expect(total.result.reported_missing).toEqual(['working_poverty_rate']);
    expect(total.enrichment.notice).toBe(
      'No reported value exists for working_poverty_rate; the modelled estimate shown for it is ILO model output, not a national observation.',
    );
    const male = await profile({ ref_area: 'KEN', sex: 'SEX_M' });
    expect(male.enrichment.notice).toBe(total.enrichment.notice);
  });

  it('words the notice for a single missing key with no modelled estimate', async () => {
    const fixture: CatalogFixture = observationCatalogFixture();
    fixture.indicatorToc = fixture.indicatorToc.filter((row) => row.id !== 'LAP_2GDP_NOC_RT_A');
    wire({
      fixture,
      routes: [
        refAreaRoute({
          reported: refAreaRows('kenReported'),
          modelled: KEN_MODELLED_MALE_POVERTY_BEFORE_WINDOW,
        }),
      ],
    });
    const male = await profile({ ref_area: 'KEN', sex: 'SEX_M' });
    expect(male.result.reported_missing).toEqual(['working_poverty_rate']);
    expect(male.enrichment.notice).toBe(
      'No reported value exists for working_poverty_rate, and it has no ILO modelled estimate either.',
    );
  });

  it('drops a headline whose dataset left the catalog, from the output and from every call', async () => {
    const fixture: CatalogFixture = observationCatalogFixture();
    fixture.indicatorToc = fixture.indicatorToc.filter((row) => row.id !== 'EMP_2IFL_SEX_RT_A');
    const wired = wire({ fixture });
    const { result } = await profile({ ref_area: 'KEN' });
    const keys = result.indicators.map((entry) => entry.key);
    expect(keys).toEqual(ALL_KEYS.filter((key) => key !== 'informal_employment_rate'));
    const codes = refAreaCalls(wired).flatMap((params) => params.indicator?.split('+') ?? []);
    expect(codes).not.toContain('EMP_2IFL_SEX_RT');
    expect(codes).not.toContain('EMP_NIFL_SEX_RT');
    expect(codes).toContain('UNE_DEAP_SEX_AGE_RT');
  });

  it('fails ServiceUnavailable before any data call when every headline dataset left the catalog', async () => {
    const fixture: CatalogFixture = observationCatalogFixture();
    fixture.indicatorToc = fixture.indicatorToc.filter(
      (row) => !MODELLED_CODES.some((code) => row.id === `${code}_A`),
    );
    const wired = wire({ fixture });
    const message =
      "None of the country profile's headline datasets is in the current ILOSTAT catalog, so no profile can be built.";
    const hint =
      'Find labour-market datasets with ilostat_search_indicators and read the area from them with ilostat_query_indicator.';
    const error = await failure({ ref_area: 'KEN' });
    expect(error.code).toBe(JsonRpcErrorCode.ServiceUnavailable);
    expect(error.message).toBe(message);
    expect(error.data).toMatchObject({ recovery: { hint } });
    expect(refAreaCalls(wired)).toHaveLength(0);

    const result = await runToolContract(getCountryProfileTool, { ref_area: 'KEN' });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.ServiceUnavailable, message },
    });
    const text = contentText(result);
    expect(text).toContain(message);
    expect(text).toContain(`Recovery: ${hint}`);
    expect(refAreaCalls(wired)).toHaveLength(0);
  });

  it('fails the whole profile when the reported call fails, rather than reporting every key missing', async () => {
    wire({
      routes: [
        refAreaRoute({
          reported: () => new Response('unavailable', { status: 503 }),
          modelled: refAreaRows('kenModelled'),
        }),
      ],
    });
    const error = await failure({ ref_area: 'KEN' });
    expect(error.code).toBe(JsonRpcErrorCode.ServiceUnavailable);
  });

  it('fails upstream_busy when only the reported call is throttled', async () => {
    wire({
      routes: [
        refAreaRoute({
          reported: () => tooManyRequests('20'),
          modelled: refAreaRows('kenModelled'),
        }),
      ],
    });
    const error = await failure({ ref_area: 'KEN' });
    expect(error.code).toBe(JsonRpcErrorCode.RateLimited);
    expect(error.data).toMatchObject({
      reason: 'upstream_busy',
      retryable: true,
      retryAfter: 20,
      recovery: { hint: UPSTREAM_BUSY_RECOVERY },
    });
  });
});

describe('aggregate', () => {
  it('skips the reported call: modelled values only, every key reported_missing', async () => {
    const wired = wire({ routes: [refAreaRoute({ modelled: refAreaRows('x01Modelled') })] });
    const { result, enrichment } = await profile({ ref_area: 'ilo_geo_x01' });
    expect(refAreaCalls(wired)).toEqual([
      {
        id: 'X01_A',
        indicator: MODELLED_CODES.join('+'),
        timefrom: '2019',
        timeto: '2024',
        format: '.json',
      },
    ]);
    expect(result.ref_area).toEqual({ code: 'X01', label: 'World', kind: 'aggregate' });
    expect(result.reported_missing).toEqual(ALL_KEYS);
    expect(result.indicators.map((entry) => [entry.key, entry.modelled])).toEqual([
      ['labour_force_participation_rate', modelled('EAP_2WAP_SEX_AGE_RT_A', 60.978)],
      ['employment_to_population_ratio', modelled('EMP_2WAP_SEX_AGE_RT_A', 58.001)],
      ['unemployment_rate', modelled('UNE_2EAP_SEX_AGE_RT_A', 4.883)],
      ['youth_unemployment_rate', modelled('UNE_2EAP_SEX_AGE_RT_A', 12.284)],
      ['youth_neet_rate', modelled('EIP_2EET_SEX_RT_A', 19.919)],
      ['informal_employment_rate', modelled('EMP_2IFL_SEX_RT_A', 57.773)],
      ['employment', modelled('EMP_2EMP_SEX_AGE_NB_A', 3562431.135)],
      ['labour_income_share', modelled('LAP_2GDP_NOC_RT_A', 52.5)],
      ['working_poverty_rate', modelled('SDG_0111_SEX_AGE_RT_A', 8.088)],
    ]);
    expect(result.indicators.every((entry) => entry.reported === undefined)).toBe(true);
    expect(enrichment.notice).toBe(
      `No reported value exists for ${ALL_KEYS.join(', ')}; the modelled estimates shown for them are ILO model output, not national observations.`,
    );
  });

  it('takes working poverty by sex at 2023 from the same one cached call', async () => {
    const wired = wire({ routes: [refAreaRoute({ modelled: refAreaRows('x01Modelled') })] });
    const povertyOf = async (sex: string) =>
      (await profile({ ref_area: 'X01', sex })).result.indicators.find(
        (entry) => entry.key === 'working_poverty_rate',
      )?.modelled;
    expect(await povertyOf('SEX_T')).toEqual(modelled('SDG_0111_SEX_AGE_RT_A', 8.088));
    expect(await povertyOf('SEX_M')).toEqual(modelled('SDG_0111_SEX_AGE_RT_A', 7.933, {}, '2023'));
    expect(await povertyOf('SEX_F')).toEqual(modelled('SDG_0111_SEX_AGE_RT_A', 8.855, {}, '2023'));
    expect(refAreaCalls(wired)).toHaveLength(1);
  });
});

describe('errors', () => {
  it('logs an unknown area at notice, outages at error', () => {
    const severities = Object.fromEntries(
      (getCountryProfileTool.errors ?? []).map((entry: { reason: string; severity?: string }) => [
        entry.reason,
        entry.severity ?? 'error',
      ]),
    );
    expect(severities).toEqual({
      unknown_area: 'notice',
      upstream_busy: 'error',
      catalog_unavailable: 'error',
    });
  });

  it.each([
    ['a well-formed code the catalog lacks', 'ZZZ'],
    ['an area only the dictionary knows, with no annual data', 'ANT'],
  ])('unknown_area: %s, before any data call', async (_label, code) => {
    const wired = wire();
    const error = await failure({ ref_area: code });
    expect(error.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(error.data).toMatchObject({
      reason: 'unknown_area',
      refArea: code,
      recovery: { hint: UNKNOWN_AREA_RECOVERY },
    });
    expect(error.message).toBe(`${code} is not an ILOSTAT reference area with annual data.`);
    expect(refAreaCalls(wired)).toHaveLength(0);
  });

  it('upstream_busy: the data calls are throttled', async () => {
    wire({
      routes: [
        refAreaRoute({ reported: () => tooManyRequests(), modelled: () => tooManyRequests() }),
      ],
    });
    const error = await failure({ ref_area: 'KEN' });
    expect(error.code).toBe(JsonRpcErrorCode.RateLimited);
    expect(error.data).toMatchObject({
      reason: 'upstream_busy',
      retryable: true,
      recovery: { hint: UPSTREAM_BUSY_RECOVERY },
    });
  });

  const html = (status: number) => () =>
    new Response('<!DOCTYPE html><html><body>blocked</body></html>', {
      status,
      headers: { 'content-type': 'text/html; charset=UTF-8' },
    });
  const plain = (status: number) => () =>
    new Response('error', { status, headers: { 'content-type': 'text/plain' } });

  it.each([
    ['404', plain(404), JsonRpcErrorCode.NotFound, undefined],
    ['403', plain(403), JsonRpcErrorCode.Forbidden, undefined],
    ['422', plain(422), JsonRpcErrorCode.ValidationError, undefined],
    ['500', plain(500), JsonRpcErrorCode.ServiceUnavailable, undefined],
    ['503', plain(503), JsonRpcErrorCode.ServiceUnavailable, undefined],
    ['504', plain(504), JsonRpcErrorCode.Timeout, undefined],
    ['429', () => tooManyRequests('20'), JsonRpcErrorCode.RateLimited, 'upstream_busy'],
    ['HTML page on 200', html(200), JsonRpcErrorCode.RateLimited, 'upstream_busy'],
    ['Cloudflare challenge', challengePage, JsonRpcErrorCode.RateLimited, 'upstream_busy'],
  ] as const)(
    'a %s on the modelled call alone fails the whole profile',
    async (_label, body, code, reason) => {
      const wired = wire({
        routes: [refAreaRoute({ reported: refAreaRows('kenReported'), modelled: body })],
      });
      const error = await failure({ ref_area: 'KEN', sex: 'SEX_F' });
      expect(error.code).toBe(code);
      if (reason) expect(error.data).toMatchObject({ reason });
      // The failed call is the modelled one: timefrom and timeto, never latestyear.
      const modelledCall = refAreaCalls(wired).find((params) => params.timeto !== undefined);
      expect(modelledCall).toMatchObject({ timefrom: '2019', timeto: '2024' });
      expect(modelledCall).not.toHaveProperty('latestyear');
    },
  );

  it('a modelled call that sends no response headers within headersMs fails the profile Timeout', async () => {
    wire({
      routes: [
        {
          method: 'GET',
          match: (request) =>
            isRefAreaData(request) && new URL(request.url).searchParams.has('timeto'),
          // Never answers; rejects once the client's header clock aborts the request.
          respond: (request) =>
            new Promise<Response>((_resolve, reject) => {
              request.signal.addEventListener('abort', () => reject(request.signal.reason), {
                once: true,
              });
            }),
        },
        refAreaRoute({ reported: refAreaRows('kenReported'), modelled: [] }),
      ],
      rplumber: { timeouts: { headersMs: 20, stallMs: 1_000, bodyMs: 5_000 } },
    });
    const error = await failure({ ref_area: 'KEN' });
    expect(error.code).toBe(JsonRpcErrorCode.Timeout);
  });

  it('catalog_unavailable: the catalog could not be loaded', async () => {
    const wired = wire({
      routes: [
        {
          match: (request) => isRplumber(request, '/metadata/toc/indicator'),
          respond: () => new Response('unavailable', { status: 503 }),
        },
        KEN_ROUTE,
      ],
    });
    const error = await failure({ ref_area: 'KEN' });
    expect(error.code).toBe(JsonRpcErrorCode.ServiceUnavailable);
    expect(error.data).toMatchObject({
      reason: 'catalog_unavailable',
      retryable: true,
      recovery: { hint: CATALOG_UNAVAILABLE_RECOVERY },
    });
    expect(refAreaCalls(wired)).toHaveLength(0);
  });

  it.each([
    ['a country name', { ref_area: 'KENYA' }],
    ['a code with a line break', { ref_area: 'K\nE' }],
    ['a missing ref_area', { ref_area: undefined }],
    ['the other sex, which headlines never carry', { ref_area: 'KEN', sex: 'other' }],
    ['an unknown sex alias', { ref_area: 'KEN', sex: 'X' }],
  ])('invalid_arguments: %s fails the schema before any request', async (_label, args) => {
    const wired = wire();
    const result = await runToolContract(getCountryProfileTool, args);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.InvalidParams, data: { reason: 'invalid_arguments' } },
    });
    expect(wired.http.calls).toHaveLength(0);
  });
});

describe('format()', () => {
  it('renders the area header, the value table, sources and notes, and the missing line', async () => {
    wire();
    const lines = render((await profile({ ref_area: 'KEN' })).result).split('\n');
    for (const line of [
      '## Kenya (KEN)',
      'Kind: country · Sex: SEX_T · Income group: Lower-middle income (X03) · Region: Africa (X06) · Subregion: Sub-Saharan Africa (X13)',
      'Modelled values through 2024 (older editions may stop earlier). Projections are excluded.',
      '| indicator | reported | modelled | unit |',
      '| Unemployment rate, 15+ (unemployment_rate) | 5.585 (2021) | 5.487 (2024, modelled_estimate) | % |',
      '| Informal employment rate (informal_employment_rate) | 86.489 (2019) | — | % |',
      '| Employment, 15+ (employment) | 19575.268 (2021) | 22712.782 (2024, modelled_estimate) | thousands |',
      '| Labour income share of GDP (labour_income_share) | — | 33.319 (2024, modelled_estimate) | % |',
      '| Working poverty rate, 15+ (working_poverty_rate) | — | 34.025 (2024, modelled_estimate, A Adjusted) | % |',
      '**Sources and notes:**',
      '- unemployment_rate: reported UNE_DEAP_SEX_AGE_RT_A from BX:3465 (HS - Continuous household survey) · note R1:3513: Repository: ILO-STATISTICS - Micro data processing · modelled UNE_2EAP_SEX_AGE_RT_A (Nov. 2025 edition)',
      '- labour_income_share: modelled LAP_2GDP_NOC_RT_A (Nov. 2025 edition)',
      '**No reported value:** labour_income_share, working_poverty_rate',
      'Catalog as of 2026-09-26T12:00:00.000Z',
      ATTRIBUTION,
    ]) {
      expect(lines).toContain(line);
    }
  });

  it('marks an indicator with neither value', async () => {
    // World employment without its modelled rows
    const modelledRows = refAreaRows('x01Modelled').filter(
      (row) => row.indicator !== 'EMP_2EMP_SEX_AGE_NB',
    );
    wire({ routes: [refAreaRoute({ modelled: modelledRows })] });
    const lines = render((await profile({ ref_area: 'X01' })).result).split('\n');
    expect(lines).toContain('## World (X01)');
    expect(lines).toContain('Kind: aggregate · Sex: SEX_T');
    expect(lines).toContain('| Employment, 15+ (employment) | — | — | thousands |');
    expect(lines).toContain('- employment: no values');
  });

  it('flattens CR/LF in the area and note labels so none escapes its line', async () => {
    const fixture = observationCatalogFixture();
    for (const row of fixture.refAreaToc) {
      if (row.ref_area === 'KEN') row['ref_area.label'] = 'Kenya\r\n# injected';
    }
    const note = fixture.dictionaries.note_source?.find((row) => row.note_source === 'R1:3513');
    if (note) note['note_source.label'] = 'Repository\n## injected';
    wire({ fixture });
    const { result } = await profile({ ref_area: 'KEN' });
    expect(result.ref_area.label).toBe('Kenya\r\n# injected');
    const lines = render(result).split('\n');
    expect(lines).toContain('## Kenya # injected (KEN)');
    expect(lines.some((line) => line.includes('note R1:3513: Repository ## injected'))).toBe(true);
    expect(lines.some((line) => line.startsWith('#') && !line.startsWith('## Kenya'))).toBe(false);
  });

  it('flattens line breaks in upstream codes, verbatim in structuredContent', async () => {
    const fixture = observationCatalogFixture();
    for (const row of fixture.refAreaToc) {
      if (row.ref_area === 'KEN') row.ilo_region = 'X06\n## r|s';
    }
    const reportedRows = refAreaRows('kenReported').map((row) =>
      row.indicator === 'UNE_DEAP_SEX_AGE_RT'
        ? { ...row, source: 'BX:3465\n## o|p', note_source: 'R1:3513\n## n|m' }
        : row,
    );
    wire({
      fixture,
      routes: [refAreaRoute({ reported: reportedRows, modelled: refAreaRows('kenModelled') })],
    });
    const result = await runToolContract(getCountryProfileTool, { ref_area: 'KEN' });
    expect(result.isError).toBeFalsy();
    const structured = result.structuredContent as Output;
    expect(structured.ref_area.region?.code).toBe('X06\n## R|S');
    expect(
      structured.indicators.find((entry) => entry.key === 'unemployment_rate')?.reported,
    ).toMatchObject({ source: 'BX:3465\n## o|p', notes: [{ code: 'R1:3513\n## n|m' }] });
    const lines = contentText(result).split('\n');
    expect(lines.some((line) => line.includes('Region: Africa (X06 ## R|S)'))).toBe(true);
    expect(
      lines.some((line) =>
        line.startsWith(
          '- unemployment_rate: reported UNE_DEAP_SEX_AGE_RT_A from BX:3465 ## o|p · note R1:3513 ## n|m',
        ),
      ),
    ).toBe(true);
    expect(lines.filter((line) => /^## [a-zA-Z]\|/.test(line))).toEqual([]);
  });
});

describe('contract envelope (runToolContract)', () => {
  it('a country page validates and carries the same values on both surfaces', async () => {
    wire();
    const result = await runToolContract(getCountryProfileTool, { ref_area: 'KEN', sex: 'F' });
    expect(result.isError).toBeFalsy();
    const structured = result.structuredContent as Output & { notice?: string };
    expect(structured.sex).toBe('SEX_F');
    expect(structured.notice).toBe(REPORTED_MISSING_NOTICE);
    const text = contentText(result);
    for (const entry of structured.indicators) {
      if (entry.reported) {
        expect(text).toContain(`${entry.reported.value} (${entry.reported.period})`);
        expect(text).toContain(
          `reported ${entry.reported.dataset_id} from ${entry.reported.source}`,
        );
      }
      if (entry.modelled) {
        expect(text).toContain(
          `${entry.modelled.value} (${entry.modelled.period}, modelled_estimate`,
        );
      }
    }
    expect(text).toContain(structured.notice ?? '');
  });

  it('an aggregate page validates with no reported values', async () => {
    wire({ routes: [refAreaRoute({ modelled: refAreaRows('x01Modelled') })] });
    const result = await runToolContract(getCountryProfileTool, { ref_area: 'X01' });
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({
      ref_area: { code: 'X01', kind: 'aggregate' },
      reported_missing: ALL_KEYS,
    });
    expect(contentText(result)).toContain(`**No reported value:** ${ALL_KEYS.join(', ')}`);
  });

  it('unknown_area reaches both surfaces with its reason and recovery', async () => {
    wire();
    const result = await runToolContract(getCountryProfileTool, { ref_area: 'ZZZ' });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.ValidationError,
        data: { reason: 'unknown_area', recovery: { hint: UNKNOWN_AREA_RECOVERY } },
      },
    });
    const text = contentText(result);
    expect(text).toContain('ZZZ is not an ILOSTAT reference area with annual data.');
    expect(text).toContain(`Recovery: ${UNKNOWN_AREA_RECOVERY}`);
    expect(text).toContain('reason unknown_area');
  });
});
