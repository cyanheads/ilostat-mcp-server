/**
 * @fileoverview Published bloc membership through the catalog, lookup and observation tools.
 * @module tests/tools/bloc-membership.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { encodeCursor } from '@cyanheads/mcp-ts-core/utils';
import { afterEach, describe, expect, it } from 'vitest';
import { compareGeographiesTool } from '@/mcp-server/tools/definitions/compare-geographies.tool.js';
import { listReferenceTool } from '@/mcp-server/tools/definitions/list-reference.tool.js';
import { queryIndicatorTool } from '@/mcp-server/tools/definitions/query-indicator.tool.js';
import { disposeIlostatServices } from '@/services/ilostat-services.js';
import {
  callUrls,
  csvResponse,
  fixtureText,
  INDICATOR_CSV,
  indicatorDataRoute,
  isIndicatorData,
  observationCatalogFixture,
  upstreamParams,
  wireServices,
} from '../helpers/ilostat-upstream.js';
import { guardNetwork } from '../helpers/network-guard.js';

guardNetwork();
afterEach(disposeIlostatServices);

const UNE = 'UNE_DEAP_SEX_AGE_RT_A';
const HEADER = 'region,region.label,ref_area\n';
const CSV = `${HEADER}X83,G20,USA
X83,G20,KEN
X83,G20,USA
X88,G7,USA
X05,High income,KEN
X99,World: Lower-middle income excluding India,KEN
`;

function wire(respond = () => csvResponse(CSV)) {
  const fixture = observationCatalogFixture();
  fixture.dictionaries.ref_area?.push(
    { ref_area: 'X83', 'ref_area.label': 'G20' },
    { ref_area: 'X88', 'ref_area.label': 'G7' },
  );
  const { services, http } = wireServices({
    fixture,
    routes: [
      { match: 'https://rplumber.ilo.org/aggregate/region?format=.csv', respond },
      indicatorDataRoute(fixtureText(INDICATOR_CSV.uneDeap)),
    ],
  });
  return {
    catalog: services.catalog,
    sent: () => callUrls(http, isIndicatorData).map((url) => upstreamParams(url).get('ref_area')),
  };
}

function text(result: Awaited<ReturnType<typeof runToolContract>>): string {
  return result.content.map((block) => (block.type === 'text' ? block.text : '')).join('\n');
}

describe('ILOSTAT area groups', () => {
  it('keeps income groups from the reference-area ToC and excludes other cross-classifications', async () => {
    wire();
    const result = await runToolContract(listReferenceTool, {
      topic: 'area_groups',
      codes: ['X05', 'X99'],
    });
    expect(result.structuredContent).toMatchObject({
      entries: [{ code: 'X05', group_types: ['income_group'], member_count: 2 }],
      not_found: ['X99'],
    });
    expect(text(result)).toContain('group income_group · 2 members');
  });

  it('lists distinct members in code order only on an exact lookup', async () => {
    wire();
    const browse = await runToolContract(listReferenceTool, {
      topic: 'area_groups',
      filter: 'G20',
    });
    expect(browse.structuredContent).toMatchObject({
      entries: [{ code: 'X83', group_types: ['bloc'], member_count: 2 }],
    });
    expect(browse.structuredContent).not.toHaveProperty('entries.0.members');
    expect(text(browse)).toContain('G20 · group bloc · 2 members');
    const exact = await runToolContract(listReferenceTool, {
      topic: 'area_groups',
      codes: ['ilo_geo_x83', 'X83'],
    });
    expect(exact.structuredContent).toMatchObject({
      total: 1,
      entries: [{ code: 'X83', members: [{ code: 'KEN' }, { code: 'USA' }] }],
    });
    expect(text(exact)).toContain('members: KEN Kenya, USA United States of America');
  });

  it('uses all twelve published lists directly, including both exclusions', async () => {
    const fixture = observationCatalogFixture();
    const published = [
      ['X82', 'European Union 28', 'FRA'],
      ['X83', 'G20', 'KEN'],
      ['X84', 'ASEAN', 'IDN'],
      ['X85', 'BRICS', 'CHN'],
      ['X87', 'World excluding BRICS', 'ABW'],
      ['X88', 'G7', 'USA'],
      ['X89', 'MENA', 'JOR'],
      ['X90', 'Arab League', 'JOR'],
      ['X91', 'CARICOM', 'BRB'],
      ['X92', 'European Union 27', 'FRA'],
      ['X97', 'APEC', 'CHN'],
      ['X98', 'World excluding India and China', 'USA'],
    ] as const;
    fixture.dictionaries.ref_area?.push(
      { ref_area: 'FRA', 'ref_area.label': 'France' },
      { ref_area: 'BRB', 'ref_area.label': 'Barbados' },
      { ref_area: 'IDN', 'ref_area.label': 'Indonesia' },
      ...published.map(([code, label]) => ({ ref_area: code, 'ref_area.label': label })),
    );
    const csv = `${HEADER}${published.map((row) => row.join(',')).join('\n')}`;
    wireServices({
      fixture,
      routes: [
        {
          match: 'https://rplumber.ilo.org/aggregate/region?format=.csv',
          respond: () => csvResponse(csv),
        },
      ],
    });
    const result = await runToolContract(listReferenceTool, {
      topic: 'area_groups',
      codes: published.map(([code]) => code),
    });
    expect(result.structuredContent).not.toHaveProperty('notice');
    const listed = listReferenceTool.output?.parse(result.structuredContent);
    expect(listed?.total).toBe(12);
    expect(
      listed?.entries.map((entry) => [entry.code, entry.members?.map((member) => member.code)]),
    ).toEqual([
      ['X82', ['FRA']],
      ['X83', ['KEN']],
      ['X84', ['IDN']],
      ['X85', ['CHN']],
      ['X87', ['ABW']],
      ['X88', ['USA']],
      ['X89', ['JOR']],
      ['X90', ['JOR']],
      ['X91', ['BRB']],
      ['X92', ['FRA']],
      ['X97', ['CHN']],
      ['X98', ['USA']],
    ]);
    for (const [code, label, member] of published) {
      expect(text(result)).toContain(
        `**${code}** — ${label} · group bloc · 1 member\n  - members: ${member} `,
      );
    }
  });

  it('combines the membership notice with misses, filtering and paging', async () => {
    wire();
    const lookup = {
      topic: 'area_groups',
      codes: ['X01', 'X83', 'X88', 'x92', 'X99'],
      limit: 1,
    } as const;
    let cursor: string | undefined;
    for (const code of ['X01', 'X83', 'X88']) {
      const result = await runToolContract(listReferenceTool, { ...lookup, cursor });
      expect(result.structuredContent).toMatchObject({
        entries: [{ code }],
        total: 3,
        not_found: ['X99'],
        notice: expect.stringContaining('X92'),
      });
      expect(text(result)).toContain('Bloc membership is unavailable');
      expect(text(result)).toContain('X92');
      expect(text(result)).toContain(`**${code}**`);
      cursor = listReferenceTool.output?.parse(result.structuredContent).next_cursor;
      expect(Boolean(cursor)).toBe(code !== 'X88');
    }
    const past = await runToolContract(listReferenceTool, {
      ...lookup,
      cursor: encodeCursor({ offset: 3, limit: 1 }),
    });
    expect(past.structuredContent).toMatchObject({ entries: [], total: 3 });
    expect(text(past)).toContain('past the last result');
    expect(text(past)).toContain('Bloc membership is unavailable');
    const filtered = await runToolContract(listReferenceTool, {
      topic: 'area_groups',
      filter: 'EU27',
      limit: 501,
    });
    expect(filtered.structuredContent).toMatchObject({ entries: [], total: 0, cap: 500 });
    expect(text(filtered)).toContain('No available area_groups entry matched');
    expect(text(filtered)).toContain('Bloc membership is unavailable');
  });

  it.each(['', HEADER, 'unexpected,columns\nX83,USA\n', `${CSV},G20,KEN\n`])(
    'discloses an empty or malformed file and keeps the ToC usable (%#)',
    async (csv) => {
      wire(() => csvResponse(csv));
      const result = await runToolContract(listReferenceTool, {
        topic: 'area_groups',
        codes: ['X83', 'X06', 'X99'],
      });
      expect(result.structuredContent).toMatchObject({
        entries: [{ code: 'X06', member_count: 1 }],
        not_found: ['X99'],
        notice: expect.stringContaining('X83'),
      });
      expect(text(result)).toContain('X83');
      expect(text(result)).toContain('**Not found:** X99');
    },
  );

  it.each(['X01', 'ZZZ', ''])(
    'rejects only the bloc containing the invalid member %j',
    async (bad) => {
      wire(() => csvResponse(`${CSV}X83,G20,${bad}\n`));
      const result = await runToolContract(listReferenceTool, {
        topic: 'area_groups',
        codes: ['X83', 'X88'],
      });
      expect(result.structuredContent).toMatchObject({
        entries: [{ code: 'X88', member_count: 1 }],
        notice: expect.stringContaining('X83'),
      });
      expect(result.structuredContent).not.toHaveProperty('not_found');
      expect(text(result)).toContain('X83');
    },
  );

  for (const [tool, input] of [
    [queryIndicatorTool, { dataset_ids: [UNE] }],
    [compareGeographiesTool, { dataset_id: UNE }],
  ] as const) {
    it(`${tool.name} unions countries with explicit areas and refreshes without a ToC change`, async () => {
      let csv = CSV;
      const { sent, catalog } = wire(() => csvResponse(csv));
      const request = { ...input, area_group: 'ilo_geo_x83' };
      const result = await runToolContract(tool, { ...request, ref_areas: ['USA', 'X83', 'usa'] });
      expect(result.structuredContent).toMatchObject({
        applied_filters: {
          area_group: { code: 'X83', label: 'G20', member_count: 2 },
          ref_area_count: 3,
        },
      });
      expect(text(result)).toContain('area_group X83 (G20, 2 countries)');
      expect(sent()).toEqual(['USA+X83+KEN']);
      csv = HEADER;
      await catalog.refresh();
      const missing = await runToolContract(tool, { ...request, ref_areas: ['USA'] });
      expect(missing.structuredContent).toMatchObject({
        error: { data: { reason: 'bloc_membership_unavailable' } },
      });
      expect(sent()).toEqual(['USA+X83+KEN']);
      csv = `${HEADER}X83,G20,KEN\n`;
      await catalog.refresh();
      const recovered = await runToolContract(tool, request);
      expect(recovered.structuredContent).toMatchObject({
        applied_filters: { area_group: { code: 'X83', member_count: 1 }, ref_area_count: 1 },
      });
      expect(sent()).toEqual(['USA+X83+KEN', 'KEN']);
    });

    it(`${tool.name} distinguishes unavailable membership from an unknown group before a data request`, async () => {
      const { sent } = wire(() => new Response(null, { status: 503 }));
      const result = await runToolContract(tool, { ...input, area_group: 'X83' });
      expect(result.structuredContent).toMatchObject({
        error: {
          code: JsonRpcErrorCode.ServiceUnavailable,
          data: {
            reason: 'bloc_membership_unavailable',
            retryable: true,
            recovery: {
              hint: 'Pass the member countries in ref_areas or retry after the next catalog refresh.',
            },
          },
        },
      });
      expect(text(result)).toContain('bloc_membership_unavailable');
      expect(text(result)).toContain('Pass the member countries in ref_areas');
      const unknown = await runToolContract(tool, { ...input, area_group: 'X99' });
      expect(unknown.structuredContent).toMatchObject({
        error: { data: { reason: 'unknown_area_group' } },
      });
      expect(sent()).toEqual([]);
    });
  }
});
