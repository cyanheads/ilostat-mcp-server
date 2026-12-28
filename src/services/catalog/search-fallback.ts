/**
 * @fileoverview Area and category vocabulary consulted only when the indicator text cannot answer.
 * @module services/catalog/search-fallback
 */

import { inlineText, normalizeText, wordsOf } from './text.js';
import type { CatalogSnapshot, ClassificationCode, Indicator, RefArea } from './types.js';

const AREA_CLASSIFICATIONS = new Set(['CBR', 'CCT', 'CDS', 'CPR', 'CRS']);

/** Retain word positions in area names so a phrase can disambiguate a shared word. */
export function buildSearchFallback(
  refAreas: Map<string, RefArea>,
  classifications: Map<string, ClassificationCode>,
  indicators: Indicator[],
) {
  const areas = new Map<string, { code: string; words: string[]; start: number }[]>();
  for (const { code, label } of refAreas.values()) {
    const words = normalizeText(label).split(' ');
    for (const [start, word] of words.entries()) {
      const matches = areas.get(word) ?? [];
      matches.push({ code, words, start });
      areas.set(word, matches);
    }
  }

  const used = new Set(indicators.flatMap((indicator) => indicator.classificationTypes));
  const categories = new Map<string, Set<string>>();
  for (const { label, type } of classifications.values()) {
    const colon = label.indexOf(':');
    if (colon < 0 || AREA_CLASSIFICATIONS.has(type) || !used.has(type)) continue;
    for (const word of wordsOf(label.slice(colon + 1))) {
      const types = categories.get(word) ?? new Set<string>();
      types.add(type);
      categories.set(word, types);
    }
  }
  return { areas, categories };
}

type Vocabulary = CatalogSnapshot['searchFallback'];

/** Prefer the longest contiguous phrase. A shared start is still ambiguous, even for an exact label like Congo. */
function areaAt(index: Vocabulary, tokens: string[], at: number, unknown: Set<string>) {
  const word = tokens[at];
  if (!word || !/[a-z]/.test(word)) return;
  const codes = new Set<string>();
  let length = 0;
  for (const { code, start, words } of index.areas.get(word) ?? []) {
    let size = 1;
    let hasUnknown = unknown.has(word);
    while (start + size < words.length && words[start + size] === tokens[at + size]) {
      const next = tokens[at + size];
      if (next && unknown.has(next)) hasUnknown = true;
      size++;
    }
    // A phrase made of individually searchable words must start a label (United States).
    if (!hasUnknown && (size === 1 || start !== 0)) continue;
    if (size === 1 && word === 'upper') continue;
    if (size < length) continue;
    if (size > length) codes.clear();
    length = size;
    codes.add(code);
  }
  const [code] = codes;
  if (!code) return;
  const phrase = tokens.slice(at, at + length).join(' ');
  const guidance =
    codes.size === 1
      ? `pass ref_areas: ["${inlineText(code)}"] to ilostat_query_indicator`
      : `use ilostat_list_reference with topic: "ref_areas" and filter: "${phrase}" to choose a code`;
  return {
    length,
    notice: `Set aside "${phrase}" as an area name. Search does not check coverage, so ${guidance}.`,
  };
}

/** Whole category words only. A singular query can name a plural label and vice versa. */
function categoryTypes(index: Vocabulary, word: string): Set<string> {
  const forms = [word, `${word}s`];
  if (word.length > 3 && word.endsWith('s')) forms.push(word.slice(0, -1));
  const types = new Set<string>();
  for (const form of forms) {
    for (const type of index.categories.get(form) ?? []) types.add(type);
  }
  return types;
}

/** Resolve phrases before deduplication, preserving terms that also occur outside a name. */
export function resolveSearchFallback(index: Vocabulary, tokens: string[], unknown: Set<string>) {
  const terms: string[] = [];
  const notices = new Set<string>();
  const categories = new Map<string, Set<string>>();
  for (let at = 0; at < tokens.length; at++) {
    const word = tokens[at];
    if (!word) continue;
    const area = areaAt(index, tokens, at, unknown);
    if (area) {
      if (tokens[at - 1] === 'in') terms.pop();
      notices.add(area.notice);
      at += area.length - 1;
      continue;
    }
    if (unknown.has(word) && /[a-z]/.test(word)) {
      const types = categoryTypes(index, word);
      if (types.size) {
        // "secondary" alone occurs in unrelated definitions. Keep the education phrase together.
        const upper = word === 'upper' && tokens[at + 1] === 'secondary' && types.has('EDU');
        if (tokens[at - 1] === 'in') terms.pop();
        categories.set(upper ? 'upper secondary' : word, types);
        if (upper) at++;
        continue;
      }
    }
    terms.push(word);
  }
  return { terms: [...new Set(terms)], notices, categories };
}
