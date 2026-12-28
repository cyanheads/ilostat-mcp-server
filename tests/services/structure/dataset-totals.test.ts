/**
 * @fileoverview Dataset totals, including overlapping classification versions and
 * datasets whose widest age group differs from the global dictionary's first code.
 * @module tests/services/structure/dataset-totals.test
 */
import { describe, expect, it } from 'vitest';
import { isTotal } from '@/services/structure/dataset-totals.js';
import { guardNetwork } from '../../helpers/network-guard.js';

guardNetwork();
describe('dataset totals', () => {
  it.each([
    ['AGE_YTHADULT_YGE15', 'AGE_YTHADULT_Y15-24'],
    ['AGE_AGGREGATE_YGE15', 'AGE_AGGREGATE_Y25-54'],
    ['AGE_10YRBANDS_YGE15', 'AGE_10YRBANDS_Y15-24'],
    ['AGE_5YRBANDS_YGE15', 'AGE_5YRBANDS_Y15-19'],
    ['AGE_YTHBANDS_Y15-29', 'AGE_YTHBANDS_Y15-24'],
    ['AGE_YTHBANDS_Y15-24', 'AGE_YTHBANDS_Y20-24'],
    ['AGE_CLDVERSION_Y00-14', 'AGE_CLDVERSION_Y00-04'],
    ['AGE_CLDVERSION_Y05-17', 'AGE_CLDVERSION_Y15-17'],
    ['GEO_COV_NAT', 'GEO_COV_RUR'],
    ['COI_COICOP_CP01T12', 'COI_COICOP_CP01'],
    ['GOV_LVL_TOTAL', 'GOV_LVL_PSE'],
    ['OCU_ISCO08_TOTAL', 'OCU_ISCO08_1'],
  ])('marks %s even after another code in the same version', (total, other) => {
    const list = new Set([other, total]);
    expect([...list].filter((code) => isTotal(code, list))).toEqual([total]);
  });
  it.each([
    'CUR_TYPE_LCU',
    'DCL_DECILE_01',
    'JBF_FTE_FTE40',
    'AGE_YTHADULT_Y15-64',
    'GEO_COV_RUR',
    'COI_COICOP_CP01',
  ])('does not promote %s', (code) => {
    expect(isTotal(code, new Set([code]))).toBe(false);
  });
});
