/**
 * @fileoverview Aggregate codes for dataset dictionaries, which carry labels but no total flag.
 * @module services/structure/dataset-totals
 */

import type { CatalogSnapshot } from '@/services/catalog/types.js';
import { classificationInSlot } from '@/services/observations/request-validation.js';
import type { DatasetLists } from './structure-service.js';

const AGGREGATES = new Set([
  'AGE_YTHADULT_YGE15',
  'AGE_AGGREGATE_YGE15',
  'AGE_10YRBANDS_YGE15',
  'AGE_5YRBANDS_YGE15',
  'AGE_CLDVERSION_Y00-14',
  'AGE_CLDVERSION_Y05-17',
  'AGE_YTHBANDS_Y15-29',
  'GEO_COV_NAT',
  'COI_COICOP_CP01T12',
]);

/** The youth aggregate spans ages 15–24 on NEET datasets and 15–29 on wider youth datasets. */
export function isTotal(code: string, codes: ReadonlySet<string>): boolean {
  return (
    code.endsWith('_TOTAL') ||
    AGGREGATES.has(code) ||
    (code === 'AGE_YTHBANDS_Y15-24' &&
      !codes.has('AGE_YTHBANDS_Y15-29') &&
      !codes.has('AGE_YTHBANDS_Y25-29'))
  );
}

/** Return only a total the caller can pass back in the same slot. */
export function defaultClassification(
  snapshot: CatalogSnapshot,
  lists: DatasetLists,
  slot: 'classif1' | 'classif2',
): string | undefined {
  const codes = lists[slot];
  if (!codes) return;
  for (const code of codes) {
    if (isTotal(code, codes) && classificationInSlot(snapshot, code, slot)) return code;
  }
  return undefined;
}
