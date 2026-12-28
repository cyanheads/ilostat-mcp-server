/**
 * @fileoverview Supplemental bloc membership from ILOSTAT's undated region lists.
 * @module services/catalog/blocs
 */

import type { CatalogSnapshot } from './types.js';

/** Only these blocs use /aggregate/region. Its income groups differ from the ToC's. */
export const BLOC_CODES: ReadonlySet<string> = new Set([
  'X82',
  'X83',
  'X84',
  'X85',
  'X87',
  'X88',
  'X89',
  'X90',
  'X91',
  'X92',
  'X97',
  'X98',
]);

/**
 * Replace the previous membership even on a failed refresh. An incomplete list
 * would silently omit countries from comparisons, so one invalid member makes
 * that whole bloc unavailable. Other blocs and all ToC groups stay independent.
 */
export function withBlocs(
  snapshot: CatalogSnapshot,
  regions: ReadonlyMap<string, Set<string>> | undefined,
): CatalogSnapshot {
  const groups = new Map(snapshot.areaGroups);
  for (const code of BLOC_CODES) {
    groups.delete(code);
    const area = snapshot.refAreas.get(code);
    const countries = regions?.get(code);
    if (area?.kind !== 'aggregate' || !countries?.size) continue;
    const members = [...countries];
    if (members.some((member) => snapshot.refAreas.get(member)?.kind !== 'country')) continue;
    groups.set(code, { code, label: area.label, types: ['bloc'], members: members.sort() });
  }
  return {
    ...snapshot,
    areaGroups: new Map([...groups].sort(([a], [b]) => a.localeCompare(b))),
  };
}
