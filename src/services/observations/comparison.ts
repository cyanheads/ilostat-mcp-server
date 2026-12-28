/**
 * @fileoverview The cross-area comparison behind `ilostat_compare_geographies`,
 * as pure functions over rows already fetched for one dataset and one slice:
 * each area's value at the requested period or its latest non-projected period,
 * the change over N years with the baseline's provenance and whether source,
 * basis, or series changed across it, a rank by value (ties share a rank), the
 * areas with no value and why, and the comparability flags. The staged
 * comparison — one row per area — has its own explicit column schema.
 * @module services/observations/comparison
 */

import type { ColumnSchema } from '@cyanheads/mcp-ts-core/canvas';
import type { Basis } from '@/services/basis/basis.js';
import type { BasisCounts } from '@/services/canvas-bridge/canvas-bridge.js';
import { periodYear, periodYearsBefore } from '@/services/catalog/codes.js';
import type { RawObservation } from '@/services/rplumber/types.js';
import { emptyBasisCounts, type ObservationRow } from './observation-rows.js';

/** Presentation order is independent of the value ranking. */
export const COMPARE_SORTS = [
  'value_desc',
  'value_asc',
  'ref_area',
  'change_asc',
  'change_desc',
] as const;
export type CompareSort = (typeof COMPARE_SORTS)[number];

export type MissingReason = 'no_value_in_window' | 'no_value_for_period' | 'not_covered';

/** An upstream row with a value, classed by basis. */
export interface Candidate {
  basis: Basis;
  raw: RawObservation & { value: number };
}

export type CompareMode =
  | {
      /** Earliest year a latest value may fall in: current year − lookback_years, never widened by change_years. */
      fromYear: number;
      includeProjections: boolean;
      kind: 'latest';
    }
  | { kind: 'period'; period: string };

export interface Change {
  /** The baseline's basis differs from the current value's. */
  basisChanged: boolean;
  /**
   * A break marker on the current value or on a row of its source after the
   * baseline; `null` when only the two endpoints were read and the current value
   * carries none, so a break between them is unknown.
   */
  breakInSeries: boolean | null;
  delta: number;
  /** The baseline observation, decoded. */
  from: ObservationRow & { value: number };
  sourceChanged: boolean;
}

export interface ComparisonEntry {
  change?: Change;
  /** Aggregates are unranked when at least one country has a value. */
  rank: number | null;
  /** The chosen observation, decoded. `value` is always set. */
  row: ObservationRow & { value: number };
}

export interface Comparison {
  basisCounts: BasisCounts;
  distinctSources: number;
  /** Ordered by the requested sort. */
  entries: ComparisonEntry[];
  missing: { reason: MissingReason; refArea: string }[];
  mixedPeriods: boolean;
  /** Distinct periods of the chosen values, newest first. */
  periods: string[];
}

export interface CompareInput {
  /** Every requested area, in request order. */
  areas: readonly string[];
  /** False when only the two endpoints were read: a break between them is unknown. Defaults to true. */
  betweenRead?: boolean;
  /** Rows with a value, per area. */
  candidates: ReadonlyMap<string, readonly Candidate[]>;
  changeYears?: number;
  decode: (raw: RawObservation) => ObservationRow;
  mode: CompareMode;
  sort: CompareSort;
}

/**
 * A `B` status or a "Break in series" (`I11:`) note: the observation was produced
 * differently from the one before it in its source's series.
 */
export const marksBreak = (raw: RawObservation): boolean =>
  raw.obsStatus === 'B' || raw.notes.some((code) => code.startsWith('I11:'));

/** Rounds away binary noise from a difference of decimal values (4.022 − 6.168). */
const roundDelta = (delta: number): number => Math.round(delta * 1e6) / 1e6;

function choose(candidates: readonly Candidate[], mode: CompareMode): Candidate | undefined {
  if (mode.kind === 'period') return candidates.find((c) => c.raw.period === mode.period);
  let latest: Candidate | undefined;
  for (const candidate of candidates) {
    if (candidate.basis === 'projection' && !mode.includeProjections) continue;
    if (periodYear(candidate.raw.period) < mode.fromYear) continue;
    if (!latest || candidate.raw.period > latest.raw.period) latest = candidate;
  }
  return latest;
}

/**
 * The change from `base` to `current`. A break counts when it is marked on the
 * current value or on a fetched row of the current value's source after the
 * baseline; a marker on the baseline itself records a break before the span.
 */
function changeOf(
  current: Candidate,
  base: Candidate,
  candidates: readonly Candidate[],
  decode: CompareInput['decode'],
  betweenRead: boolean,
): Change {
  const from = { ...decode(base.raw), value: base.raw.value };
  const marked = candidates.some(
    (candidate) =>
      candidate.raw.source === current.raw.source &&
      candidate.raw.period > base.raw.period &&
      candidate.raw.period <= current.raw.period &&
      marksBreak(candidate.raw),
  );
  return {
    from,
    delta: roundDelta(current.raw.value - base.raw.value),
    sourceChanged: base.raw.source !== current.raw.source,
    basisChanged: base.basis !== current.basis,
    breakInSeries: marked || betweenRead ? marked : null,
  };
}

const byArea = (a: ComparisonEntry, b: ComparisonEntry) =>
  a.row.ref_area.localeCompare(b.row.ref_area);

/** A missing baseline sorts last in either direction. */
function byChange(a: ComparisonEntry, b: ComparisonEntry, direction: 1 | -1): number {
  if (!a.change) return b.change ? 1 : byArea(a, b);
  if (!b.change) return -1;
  return direction * (a.change.delta - b.change.delta) || byArea(a, b);
}

const ORDER: Record<CompareSort, (a: ComparisonEntry, b: ComparisonEntry) => number> = {
  value_desc: (a, b) => b.row.value - a.row.value || byArea(a, b),
  value_asc: (a, b) => a.row.value - b.row.value || byArea(a, b),
  ref_area: byArea,
  change_asc: (a, b) => byChange(a, b, 1),
  change_desc: (a, b) => byChange(a, b, -1),
};

/** Chooses a value per area, ranks, and flags what makes the values hard to compare. */
export function compareAreas(input: CompareInput): Comparison {
  const entries: ComparisonEntry[] = [];
  const missing: Comparison['missing'] = [];
  for (const area of input.areas) {
    const candidates = input.candidates.get(area) ?? [];
    const chosen = choose(candidates, input.mode);
    if (!chosen) {
      missing.push({
        refArea: area,
        reason: input.mode.kind === 'period' ? 'no_value_for_period' : 'no_value_in_window',
      });
      continue;
    }
    const fromPeriod =
      input.changeYears === undefined
        ? undefined
        : periodYearsBefore(chosen.raw.period, input.changeYears);
    const base = fromPeriod ? candidates.find((c) => c.raw.period === fromPeriod) : undefined;
    const row = { ...input.decode(chosen.raw), value: chosen.raw.value };
    entries.push({
      rank: null,
      row,
      ...(base
        ? { change: changeOf(chosen, base, candidates, input.decode, input.betweenRead ?? true) }
        : {}),
    });
  }

  const countries = entries.filter((entry) => entry.row.ref_area_kind === 'country');
  const byValue = (countries.length ? countries : entries).sort(ORDER.value_desc);
  byValue.forEach((entry, index) => {
    const previous = byValue[index - 1];
    entry.rank = previous && previous.row.value === entry.row.value ? previous.rank : index + 1;
  });

  const basisCounts = emptyBasisCounts();
  for (const entry of entries) basisCounts[entry.row.basis] += 1;
  const periods = [...new Set(entries.map((entry) => entry.row.period))].sort().reverse();
  return {
    entries: entries.sort(ORDER[input.sort]),
    missing,
    periods,
    mixedPeriods: periods.length > 1,
    basisCounts,
    distinctSources: new Set(entries.map((entry) => entry.row.source)).size,
  };
}

/** Refine missing reasons in place only after the dataset's area list has loaded. */
export function applyCoverage(missing: Comparison['missing'], covered: ReadonlySet<string>): void {
  for (const area of missing) {
    if (!covered.has(area.refArea)) area.reason = 'not_covered';
  }
}

/** One area of a staged comparison. */
export interface ComparisonRow extends Record<string, unknown> {
  basis: Basis;
  change_basis_changed: boolean | null;
  change_break_in_series: boolean | null;
  change_delta: number | null;
  change_from_basis: Basis | null;
  change_from_note_codes: string | null;
  change_from_note_labels: string | null;
  change_from_obs_status: string | null;
  change_from_obs_status_label: string | null;
  change_from_period: string | null;
  change_from_source: string | null;
  change_from_source_label: string | null;
  change_from_value: number | null;
  change_source_changed: boolean | null;
  dataset_id: string;
  note_codes: string | null;
  note_labels: string | null;
  obs_status: string | null;
  obs_status_label: string | null;
  period: string;
  rank: number | null;
  ref_area: string;
  ref_area_kind: 'country' | 'aggregate';
  ref_area_label: string | null;
  source: string;
  source_label: string | null;
  subperiod: number | null;
  unit: string | null;
  unit_multiplier: number | null;
  value: number;
  year: number;
}

/** Explicit schema for a staged comparison; every column nullable (the default). */
export const COMPARISON_COLUMNS: ColumnSchema[] = [
  { name: 'dataset_id', type: 'VARCHAR' },
  { name: 'rank', type: 'INTEGER' },
  { name: 'ref_area', type: 'VARCHAR' },
  { name: 'ref_area_label', type: 'VARCHAR' },
  { name: 'ref_area_kind', type: 'VARCHAR' },
  { name: 'period', type: 'VARCHAR' },
  { name: 'year', type: 'INTEGER' },
  { name: 'subperiod', type: 'INTEGER' },
  { name: 'value', type: 'DOUBLE' },
  { name: 'unit', type: 'VARCHAR' },
  { name: 'unit_multiplier', type: 'INTEGER' },
  { name: 'basis', type: 'VARCHAR' },
  { name: 'source', type: 'VARCHAR' },
  { name: 'source_label', type: 'VARCHAR' },
  { name: 'obs_status', type: 'VARCHAR' },
  { name: 'obs_status_label', type: 'VARCHAR' },
  { name: 'note_codes', type: 'VARCHAR' },
  { name: 'note_labels', type: 'VARCHAR' },
  { name: 'change_from_period', type: 'VARCHAR' },
  { name: 'change_from_value', type: 'DOUBLE' },
  { name: 'change_delta', type: 'DOUBLE' },
  { name: 'change_from_source', type: 'VARCHAR' },
  { name: 'change_from_source_label', type: 'VARCHAR' },
  { name: 'change_from_basis', type: 'VARCHAR' },
  { name: 'change_from_obs_status', type: 'VARCHAR' },
  { name: 'change_from_obs_status_label', type: 'VARCHAR' },
  { name: 'change_from_note_codes', type: 'VARCHAR' },
  { name: 'change_from_note_labels', type: 'VARCHAR' },
  { name: 'change_source_changed', type: 'BOOLEAN' },
  { name: 'change_basis_changed', type: 'BOOLEAN' },
  { name: 'change_break_in_series', type: 'BOOLEAN' },
];

export function toComparisonRow(entry: ComparisonEntry): ComparisonRow {
  const { row, change } = entry;
  return {
    dataset_id: row.dataset_id,
    rank: entry.rank,
    ref_area: row.ref_area,
    ref_area_label: row.ref_area_label,
    ref_area_kind: row.ref_area_kind,
    period: row.period,
    year: row.year,
    subperiod: row.subperiod,
    value: row.value,
    unit: row.unit,
    unit_multiplier: row.unit_multiplier,
    basis: row.basis,
    source: row.source,
    source_label: row.source_label,
    obs_status: row.obs_status,
    obs_status_label: row.obs_status_label,
    note_codes: row.note_codes,
    note_labels: row.note_labels,
    change_from_period: change?.from.period ?? null,
    change_from_value: change?.from.value ?? null,
    change_delta: change?.delta ?? null,
    change_from_source: change?.from.source ?? null,
    change_from_source_label: change?.from.source_label ?? null,
    change_from_basis: change?.from.basis ?? null,
    change_from_obs_status: change?.from.obs_status ?? null,
    change_from_obs_status_label: change?.from.obs_status_label ?? null,
    change_from_note_codes: change?.from.note_codes ?? null,
    change_from_note_labels: change?.from.note_labels ?? null,
    change_source_changed: change?.sourceChanged ?? null,
    change_basis_changed: change?.basisChanged ?? null,
    change_break_in_series: change?.breakInSeries ?? null,
  };
}
