/**
 * @fileoverview Indicator search over the catalog snapshot. Every term must match a
 * word or word prefix; a term that matches no word or word prefix anywhere in the
 * catalog is matched by its light suffix stem instead, decided against the whole
 * catalog so a filter never changes how a term matches. On a catalog-wide miss,
 * area names become guidance and category words constrain classification types.
 * The sex words (`female`, `women`, `male`, `men`) are indexed beside the breakdown
 * name of every indicator broken down by sex, and the age-group words (`youth`,
 * `young`, `adult`) beside that of every indicator broken down by age. A term naming
 * one of them, when an indicator with that breakdown matched, has the notice name
 * the `sex` filter for its values, or the age band and where its codes come from.
 * The ranking is a transparent three-tier rule with no score:
 * tier 1 when every term matches the label, tier 2 when every term matches across
 * label, subject, database, breakdown names, and code, tier 3 when the definition
 * text is needed. A sex or age word beside other terms must match but sets no tier,
 * so `female youth unemployment` ranks its hits as `unemployment` does. Within a
 * tier, indicators covering more reference areas come first, then indicator code.
 * Facets and the zero-hit notice are computed over the fully filtered match set,
 * locally.
 * @module services/catalog/search
 */

import { z } from '@cyanheads/mcp-ts-core';
import { AGE_SEARCH_WORDS, SEX_SEARCH_WORDS } from './codes.js';
import { pageOf } from './paging.js';
import { resolveSearchFallback } from './search-fallback.js';
import { inlineText, normalizeText, stemOf, termMatches } from './text.js';
import type { CatalogSnapshot, CodeLabel, Dataset, Indicator } from './types.js';

/** Validated search inputs; codes already uppercased and checked against the catalog, the cursor already decoded. */
export interface SearchParams {
  aggregatesOnly: boolean;
  breakdown?: string;
  database?: string;
  frequency?: string;
  limit: number;
  /** Measure (`rep_var`) code: keeps the indicators measuring that quantity. */
  measure?: string;
  /** Page start, from the decoded cursor; 0 for the first page. */
  offset: number;
  query?: string;
  subject?: string;
  updatedSince?: string;
}

export type MatchScope = 'label' | 'metadata' | 'definition';

export interface SearchHit {
  /** The indicator's datasets that survive every filter. */
  datasets: Dataset[];
  indicator: Indicator;
  /** Absent when browsing or matching only by classification type. */
  scope?: MatchScope;
}

export interface FacetCount extends CodeLabel {
  count: number;
}

export interface SearchFacets {
  databases: FacetCount[];
  frequencies: { code: string; count: number }[];
  subjects: FacetCount[];
}

export interface SearchResult {
  facets: SearchFacets;
  hits: SearchHit[];
  nextCursor?: string;
  /** Zero-hit guidance, a note that the query held no searchable word, the terms matched by stem, the sex filter a sex word names, the age band an age word names, or that the cursor starts past the last match. */
  notice?: string;
  total: number;
}

type Filters = Omit<SearchParams, 'limit' | 'offset' | 'query'>;

const SCOPE_RANK: Record<MatchScope, number> = { label: 0, metadata: 1, definition: 2 };

/** Whether one search term matches among an indicator's words. */
type TermMatcher = (words: readonly string[]) => boolean;

/**
 * The query's matchers: `ranked` set an indicator's tier, `required` must only
 * match somewhere in it. Categories require one matching type per word.
 */
interface QueryMatchers {
  categories: Map<string, Set<string>>;
  ranked: TermMatcher[];
  required: TermMatcher[];
  unknown: Set<string>;
}

/** A term matched by stem, with the catalog words that share its stem. */
interface StemmedTerm {
  term: string;
  words: string[];
}

/** The `SEX_*` code a term names when it is one of {@link SEX_SEARCH_WORDS} or its plural. */
function sexCodeOf(term: string): 'SEX_F' | 'SEX_M' | undefined {
  return SEX_SEARCH_WORDS.get(term.replace(/s$/, ''));
}

/** The age band a term names when it is one of {@link AGE_SEARCH_WORDS} or its plural. */
function ageBandOf(term: string): '15-24' | '25+' | undefined {
  return AGE_SEARCH_WORDS.get(term.replace(/s$/, ''));
}

/**
 * One matcher per term. A term that is a word or word prefix of any catalog word
 * keeps that rule; any other term matches the catalog words sharing its stem, and
 * the catalog word its stem spells. A sex or age word beside other terms is
 * required but not ranked: few labels hold one, so ranking by it would drop the
 * indicators broken down by sex or age out of the label tier. A query of sex and
 * age words alone ranks by them.
 */
function termMatchers(
  snapshot: CatalogSnapshot,
  terms: string[],
  categories = new Map<string, Set<string>>(),
): { matchers: QueryMatchers; stemmed: StemmedTerm[] } {
  const ranked: TermMatcher[] = [];
  const groupWords: TermMatcher[] = [];
  const stemmed: StemmedTerm[] = [];
  const unknown = new Set<string>();
  for (const term of terms) {
    const group = sexCodeOf(term) || ageBandOf(term) ? groupWords : ranked;
    if (termMatches(term, snapshot.searchVocabulary)) {
      group.push((words) => termMatches(term, words));
      continue;
    }
    const forms = snapshot.searchStems.get(stemOf(term));
    if (!forms) {
      unknown.add(term);
      continue;
    }
    const formSet = new Set(forms);
    group.push((words) => words.some((word) => formSet.has(word)));
    stemmed.push({ term, words: forms });
  }
  const matchers =
    ranked.length > 0 ? { ranked, required: groupWords } : { ranked: groupWords, required: [] };
  return { matchers: { ...matchers, categories, unknown }, stemmed };
}

const matchesAll = (matchers: TermMatcher[], words: readonly string[]) =>
  matchers.every((matches) => matches(words));

/** The tier the ranked terms reach, when the required terms match the indicator too. */
function matchScope(
  indicator: Indicator,
  { ranked, required }: QueryMatchers,
): MatchScope | undefined {
  const { label, metadata, definition } = indicator.search;
  if (!matchesAll(required, definition)) return;
  if (matchesAll(ranked, label)) return 'label';
  if (matchesAll(ranked, metadata)) return 'metadata';
  if (matchesAll(ranked, definition)) return 'definition';
  return;
}

const updateTimestamp = z.iso.datetime({ local: true, precision: 0 });

function matching(
  snapshot: CatalogSnapshot,
  matchers: QueryMatchers,
  filters: Filters,
): SearchHit[] {
  const hits: SearchHit[] = [];
  if (matchers.unknown.size) return hits;
  const categories = [...matchers.categories.values()];
  for (const indicator of snapshot.indicators) {
    if (filters.database && indicator.database.code !== filters.database) continue;
    if (filters.subject && indicator.subject.code !== filters.subject) continue;
    if (filters.breakdown && !indicator.classificationTypes.includes(filters.breakdown)) continue;
    if (filters.measure && indicator.measure.code !== filters.measure) continue;
    if (categories.some((types) => !indicator.classificationTypes.some((type) => types.has(type))))
      continue;
    const datasets = indicator.datasets.filter(
      (dataset) =>
        (!filters.frequency || dataset.frequency === filters.frequency) &&
        (!filters.aggregatesOnly || dataset.hasAggregates) &&
        (!filters.updatedSince ||
          (dataset.lastUpdate >= filters.updatedSince &&
            updateTimestamp.safeParse(dataset.lastUpdate).success)),
    );
    if (datasets.length === 0) continue;
    if (matchers.ranked.length === 0) {
      hits.push({ indicator, datasets });
      continue;
    }
    const scope = matchScope(indicator, matchers);
    if (scope) hits.push({ indicator, datasets, scope });
  }
  if (matchers.ranked.length > 0 || categories.length > 0) {
    const reach = (hit: SearchHit) => Math.max(...hit.datasets.map((dataset) => dataset.nRefArea));
    hits.sort(
      (a, b) =>
        SCOPE_RANK[a.scope ?? 'definition'] - SCOPE_RANK[b.scope ?? 'definition'] ||
        reach(b) - reach(a) ||
        a.indicator.code.localeCompare(b.indicator.code),
    );
  }
  return hits;
}

/** Hits per key, most first, then by code. */
function countBy<T extends { code: string }>(
  hits: SearchHit[],
  keys: (hit: SearchHit) => T[],
): (T & { count: number })[] {
  const counts = new Map<string, T & { count: number }>();
  for (const hit of hits) {
    for (const key of keys(hit)) {
      const entry = counts.get(key.code) ?? { ...key, count: 0 };
      entry.count += 1;
      counts.set(key.code, entry);
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.code.localeCompare(b.code));
}

function facetsOf(hits: SearchHit[]): SearchFacets {
  return {
    databases: countBy(hits, (hit) => [hit.indicator.database]),
    frequencies: countBy(hits, (hit) =>
      [...new Set(hit.datasets.map((dataset) => dataset.frequency))].map((code) => ({ code })),
    ),
    subjects: countBy(hits, (hit) => [hit.indicator.subject]),
  };
}

const indicatorCount = (n: number) =>
  `${n} indicator${n === 1 ? '' : 's'} match${n === 1 ? 'es' : ''}`;

const RELAXABLE = [
  'frequency',
  'database',
  'subject',
  'breakdown',
  'measure',
  'updatedSince',
] as const;

function without(filters: Filters, key: (typeof RELAXABLE)[number]): Filters {
  const { [key]: _omitted, ...rest } = filters;
  return rest;
}

/** Composes the zero-hit notice from whichever relaxations would yield hits, each computed locally. */
function zeroHitNotice(
  snapshot: CatalogSnapshot,
  matchers: QueryMatchers,
  filters: Filters,
): string {
  const fragments: string[] = [];
  for (const key of RELAXABLE) {
    if (!filters[key]) continue;
    const count = matching(snapshot, matchers, without(filters, key)).length;
    if (count > 0) {
      fragments.push(
        `${indicatorCount(count)} without the ${key === 'updatedSince' ? 'updated_since' : key} filter — drop it or pick another value.`,
      );
    }
  }
  if (
    filters.aggregatesOnly &&
    matching(snapshot, matchers, { ...filters, aggregatesOnly: false }).length > 0
  ) {
    fragments.push(
      'None of these indicators carries regional aggregates; the ILO modelled estimates (database ILOEST) do.',
    );
  }
  if (
    (matchers.ranked.length > 0 || matchers.categories.size || matchers.unknown.size) &&
    matching(snapshot, matchers, { aggregatesOnly: false }).length === 0
  ) {
    fragments.push(
      'No indicator matched every term. Use fewer or broader terms (for example "youth unemployment"), or browse subjects with ilostat_list_reference topic subjects and search by subject.',
    );
    if (matchers.unknown.size) {
      fragments.push(`Unmatched terms: ${[...matchers.unknown].join(', ')}.`);
    }
  }
  if (fragments.length === 0) {
    fragments.push(
      'No indicator matches these terms and filters together; drop filters one at a time to widen the search.',
    );
  }
  return fragments.join(' ');
}

/** Searches the snapshot and returns the page starting at `offset`. */
export function searchIndicators(snapshot: CatalogSnapshot, params: SearchParams): SearchResult {
  const { query, offset, limit, ...filters } = params;
  const tokens = query ? normalizeText(query).split(' ').filter(Boolean) : [];
  let terms = [...new Set(tokens)];
  let { matchers, stemmed } = termMatchers(snapshot, terms);
  let hits = matching(snapshot, matchers, filters);
  const notices: string[] = [];
  if (!hits.length && tokens.length) {
    const fallback = resolveSearchFallback(snapshot.searchFallback, tokens, matchers.unknown);
    if (
      (fallback.notices.size || fallback.categories.size) &&
      (matchers.unknown.size ||
        !snapshot.indicators.some((indicator) => matchScope(indicator, matchers)))
    ) {
      terms = fallback.terms;
      ({ matchers, stemmed } = termMatchers(snapshot, terms, fallback.categories));
      hits = matching(snapshot, matchers, filters);
      notices.push(...fallback.notices);
    }
  }
  const page = pageOf(hits, offset, limit);
  if (query && tokens.length === 0) {
    notices.push(
      'query held no searchable word (letters or digits), so indicators were browsed by filters alone.',
    );
  }
  for (const { term, words } of stemmed) {
    notices.push(
      `${term} matched no catalog word or word prefix, so it was matched by stem: ${words.join(', ')}. Check the hits are about ${term}; if those words mean something else, search a synonym instead.`,
    );
  }
  for (const [phrase, types] of matchers.categories) {
    notices.push(
      `"${phrase}" is a category in ${[...types].sort().map(inlineText).join(', ')}. Check the dataset's codes with ilostat_describe_indicator.`,
    );
  }
  const bySex = hits.some((hit) => hit.indicator.classificationTypes.includes('SEX'));
  const byAge = hits.some((hit) => hit.indicator.classificationTypes.includes('AGE'));
  for (const term of terms) {
    const code = bySex ? sexCodeOf(term) : undefined;
    if (code) {
      notices.push(
        `${term} matched indicators broken down by sex; pass sex: ["${code}"] to ilostat_query_indicator for ${code === 'SEX_F' ? 'female' : 'male'} values.`,
      );
    }
    const band = byAge ? ageBandOf(term) : undefined;
    if (band) {
      notices.push(
        `${term} matched indicators broken down by age; ${term} is the ${band} band, coded once per age classification version, so take the dataset's AGE_* codes from ilostat_describe_indicator and pass one version's codes for that band as classif1 to ilostat_query_indicator.`,
      );
    }
  }
  if (hits.length === 0) notices.push(zeroHitNotice(snapshot, matchers, filters));
  if (page.notice) notices.push(page.notice);
  return {
    hits: page.items,
    total: hits.length,
    facets: facetsOf(hits),
    ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
    ...(notices.length > 0 ? { notice: notices.join(' ') } : {}),
  };
}
