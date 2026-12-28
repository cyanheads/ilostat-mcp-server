# Changelog

All notable changes to this project. Each entry links to its full per-version file in [changelog/](changelog/).

## [0.6.0](changelog/0.6.x/0.6.0.md) — 2026-12-28 · ⚠️ Breaking

Compare countries within ILOSTAT blocs, sort by change and use the selected dataset’s own breakdown codes and coverage.

## [0.5.0](changelog/0.5.x/0.5.0.md) — 2026-12-21 · ⚠️ Breaking

Oversized page and SQL counts clamp with a notice by default, and first-page previews stop after the first row beyond ILOSTAT_MAX_ROWS.

## [0.4.0](changelog/0.4.x/0.4.0.md) — 2026-11-15 · ⚠️ Breaking

ilostat_query_indicator and ilostat_compare_geographies page their rows with limit, offset, and next_offset; query names requested areas that returned no rows; units come from the catalog; youth, young, and adult reach age-broken indicators. Breaking: ilostat_dataframe_query refuses 35 system-catalog names as aliases.

## [0.3.0](changelog/0.3.x/0.3.0.md) — 2026-10-29 · ⚠️ Breaking

Published ilostat-guide skill, sex-word search (female, men, women, male) and derived forms like disabled, provenance for query() dataframe reads, and the .mcpb bundle running with dataframes off. Breaking: an unqualified current_schema column now fails denied_function.

## [0.2.0](changelog/0.2.x/0.2.0.md) — 2026-10-15 · ⚠️ Breaking · 🛡️ Security

Per-series latest values, bounded dataframe previews and dataset batches, baseline provenance and break flags in compare changes, derived-word search, and SQL hardening from mcp-ts-core 0.13.15. Breaking: the compare period-mode filter echo and the SQL gate's denied functions.

## [0.1.2](changelog/0.1.x/0.1.2.md) — 2026-10-03

Framework 0.13.11 adoption brings clearer request errors and private dataframe scratch storage, with corrected registry launches and updated container packaging.

## [0.1.1](changelog/0.1.x/0.1.1.md) — 2026-09-26

First published release: nine tools over the ILO's keyless ILOSTAT data and SDMX APIs for indicator search and description, observation queries, country profiles, area comparisons, code decoding, and SQL over staged dataframes, with every value marked reported, modelled estimate, or projection.
