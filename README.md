<div align="center">
  <h1>@cyanheads/ilostat-mcp-server</h1>
  <p><b>Search ILOSTAT labour indicators, query and compare series, build country profiles, run SQL via MCP. STDIO or Streamable HTTP.</b>
  <div>9 Tools • 1 Skill</div>
  </p>
</div>

<div align="center">

[![Version](https://img.shields.io/badge/Version-0.4.0-blue.svg?style=flat-square)](./CHANGELOG.md) [![License](https://img.shields.io/badge/License-Apache%202.0-orange.svg?style=flat-square)](./LICENSE) [![Docker](https://img.shields.io/badge/Docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/users/cyanheads/packages/container/package/ilostat-mcp-server) [![MCP SDK](https://img.shields.io/badge/MCP%20SDK-^2.5.0-green.svg?style=flat-square)](https://modelcontextprotocol.io/) [![npm](https://img.shields.io/npm/v/@cyanheads/ilostat-mcp-server?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/@cyanheads/ilostat-mcp-server) [![TypeScript](https://img.shields.io/badge/TypeScript-^7.1.2-3178C6.svg?style=flat-square)](https://www.typescriptlang.org/) [![Bun](https://img.shields.io/badge/Bun-v1.4.4-blueviolet.svg?style=flat-square)](https://bun.sh/)

</div>

<div align="center">

[![Install in Claude Desktop](https://img.shields.io/badge/Install_in-Claude_Desktop-D97757?style=for-the-badge&logo=anthropic&logoColor=white)](https://github.com/cyanheads/ilostat-mcp-server/releases/latest/download/ilostat-mcp-server.mcpb) [![Install in Codex](https://img.shields.io/badge/Install_in-Codex-000000?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyByb2xlPSJpbWciIHZpZXdCb3g9IjAgMCAyNCAyNCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48dGl0bGU%2BT3BlbkFJPC90aXRsZT48cGF0aCBmaWxsPSJ3aGl0ZSIgZD0iTTIyLjI4MTkgOS44MjExYTUuOTg0NyA1Ljk4NDcgMCAwIDAtLjUxNTctNC45MTA4IDYuMDQ2MiA2LjA0NjIgMCAwIDAtNi41MDk4LTIuOUE2LjA2NTEgNi4wNjUxIDAgMCAwIDQuOTgwNyA0LjE4MThhNS45ODQ3IDUuOTg0NyAwIDAgMC0zLjk5NzcgMi45IDYuMDQ2MiA2LjA0NjIgMCAwIDAgLjc0MjcgNy4wOTY2IDUuOTggNS45OCAwIDAgMCAuNTExIDQuOTEwNyA2LjA1MSA2LjA1MSAwIDAgMCA2LjUxNDYgMi45MDAxQTUuOTg0NyA1Ljk4NDcgMCAwIDAgMTMuMjU5OSAyNGE2LjA1NTcgNi4wNTU3IDAgMCAwIDUuNzcxOC00LjIwNTggNS45ODk0IDUuOTg5NCAwIDAgMCAzLjk5NzctMi45MDAxIDYuMDU1NyA2LjA1NTcgMCAwIDAtLjc0NzUtNy4wNzI5em0tOS4wMjIgMTIuNjA4MWE0LjQ3NTUgNC40NzU1IDAgMCAxLTIuODc2NC0xLjA0MDhsLjE0MTktLjA4MDQgNC43NzgzLTIuNzU4MmEuNzk0OC43OTQ4IDAgMCAwIC4zOTI3LS42ODEzdi02LjczNjlsMi4wMiAxLjE2ODZhLjA3MS4wNzEgMCAwIDEgLjAzOC4wNTJ2NS41ODI2YTQuNTA0IDQuNTA0IDAgMCAxLTQuNDk0NSA0LjQ5NDR6bS05LjY2MDctNC4xMjU0YTQuNDcwOCA0LjQ3MDggMCAwIDEtLjUzNDYtMy4wMTM3bC4xNDIuMDg1MiA0Ljc4MyAyLjc1ODJhLjc3MTIuNzcxMiAwIDAgMCAuNzgwNiAwbDUuODQyOC0zLjM2ODV2Mi4zMzI0YS4wODA0LjA4MDQgMCAwIDEtLjAzMzIuMDYxNUw5Ljc0IDE5Ljk1MDJhNC40OTkyIDQuNDk5MiAwIDAgMS02LjE0MDgtMS42NDY0ek0yLjM0MDggNy44OTU2YTQuNDg1IDQuNDg1IDAgMCAxIDIuMzY1NS0xLjk3MjhWMTEuNmEuNzY2NC43NjY0IDAgMCAwIC4zODc5LjY3NjVsNS44MTQ0IDMuMzU0My0yLjAyMDEgMS4xNjg1YS4wNzU3LjA3NTcgMCAwIDEtLjA3MSAwbC00LjgzMDMtMi43ODY1QTQuNTA0IDQuNTA0IDAgMCAxIDIuMzQwOCA3Ljg3MnptMTYuNTk2MyAzLjg1NThMMTMuMTAzOCA4LjM2NCAxNS4xMTkyIDcuMmEuMDc1Ny4wNzU3IDAgMCAxIC4wNzEgMGw0LjgzMDMgMi43OTEzYTQuNDk0NCA0LjQ5NDQgMCAwIDEtLjY3NjUgOC4xMDQydi01LjY3NzJhLjc5Ljc5IDAgMCAwLS40MDctLjY2N3ptMi4wMTA3LTMuMDIzMWwtLjE0Mi0uMDg1Mi00Ljc3MzUtMi43ODE4YS43NzU5Ljc3NTkgMCAwIDAtLjc4NTQgMEw5LjQwOSA5LjIyOTdWNi44OTc0YS4wNjYyLjA2NjIgMCAwIDEgLjAyODQtLjA2MTVsNC44MzAzLTIuNzg2NmE0LjQ5OTIgNC40OTkyIDAgMCAxIDYuNjgwMiA0LjY2ek04LjMwNjUgMTIuODYzbC0yLjAyLTEuMTYzOGEuMDgwNC4wODA0IDAgMCAxLS4wMzgtLjA1NjdWNi4wNzQyYTQuNDk5MiA0LjQ5OTIgMCAwIDEgNy4zNzU3LTMuNDUzN2wtLjE0Mi4wODA1TDguNzA0IDUuNDU5YS43OTQ4Ljc5NDggMCAwIDAtLjM5MjcuNjgxM3ptMS4wOTc2LTIuMzY1NGwyLjYwMi0xLjQ5OTggMi42MDY5IDEuNDk5OHYyLjk5OTRsLTIuNTk3NCAxLjQ5OTctMi42MDY3LTEuNDk5N1oiLz48L3N2Zz4%3D)](https://developers.openai.com/codex/mcp) [![Install in GitHub Copilot](https://img.shields.io/badge/Install_in-GitHub_Copilot-000000?style=for-the-badge&logo=githubcopilot&logoColor=white)](https://vscode.dev/redirect?url=vscode:mcp/install?%7B%22name%22%3A%22ilostat-mcp-server%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40cyanheads%2Filostat-mcp-server%22%5D%7D)

[![Framework](https://img.shields.io/badge/Built%20on-@cyanheads/mcp--ts--core-67E8F9?style=flat-square)](https://www.npmjs.com/package/@cyanheads/mcp-ts-core)

</div>

<div align="center">

**Public Hosted Server:** [https://ilostat.caseyjhand.com/mcp](https://ilostat.caseyjhand.com/mcp)

</div>

---

## Overview

Labour statistics from [ILOSTAT](https://ilostat.ilo.org), the International Labour Organization's database. Find an indicator, pull observations for countries, regions, and income groups, compare areas, and build a labour-market profile, with every value marked as reported, modelled, or projected. No API key required.

### Tools

| Tool | Description |
|:---|:---|
| `ilostat_search_indicators` | Search the indicator catalog by plain-language terms and filters; each hit lists a dataset ID per available frequency |
| `ilostat_describe_indicator` | Explain one dataset: definition, unit and multiplier, breakdown codes in use, covered areas, and how its values are classed |
| `ilostat_query_indicator` | Fetch observations for up to 3 datasets per call, filtered by area or area group, sex, breakdown codes, source, and period |
| `ilostat_get_country_profile` | Headline labour-market figures for one area: latest reported value and latest ILO modelled estimate, side by side |
| `ilostat_compare_geographies` | Rank areas on one slice of one dataset at a common or latest period, with optional change over N years |
| `ilostat_list_reference` | Decode ILOSTAT's code vocabulary: areas, area groups, databases, subjects, sexes, breakdowns, sources, status flags, notes |
| `ilostat_dataframe_describe` | Describe a staged `df_<id>` dataframe by name, or list them all (off under HTTP with auth `none`), with provenance, coverage, basis counts, and column schema |
| `ilostat_dataframe_query` | Run one read-only SQL `SELECT` over staged dataframes, optionally storing the result as a new one |
| `ilostat_dataframe_drop` | Drop a staged dataframe before its TTL |

`ilostat_dataframe_drop` is off unless `ILOSTAT_DATAFRAME_DROP_ENABLED=true`, and `CANVAS_PROVIDER_TYPE=none` turns off all three dataframe tools.

### Skill

| Skill | Description |
|:---|:---|
| `ilostat-guide` | Gates for answering labour-market questions with these tools: choosing reported or ILO modelled data, finding a population group as a breakdown code, one classification version per sum, rates that do not add, source changes and breaks in trends, and SQL over staged dataframes |

Ships in `skills/` for plugin installs, the npm package, the Docker image, and the `.mcpb` bundle, and is served over MCP as `skill://ilostat-guide/SKILL.md`.

## Capability reference

### `ilostat_search_indicators` <sub>tool</sub>

- Plain-language `query` (every term must match a word or word prefix; a term no catalog word starts with matches by its stem, so `informality` finds `informal` and `disabled` finds `disability`; `female`, `women`, `male`, and `men` match every indicator broken down by sex, and the notice names the `sex` filter for `ilostat_query_indicator`; `youth`, `young`, and `adult` match every indicator broken down by age, and the notice says where that band's `AGE_*` codes come from; case, accents, and labour/labor folded) plus `frequency`, `database`, `subject`, `breakdown`, `measure`, and `aggregates_only` filters; omit `query` to browse by filters
- Up to 50 hits per page (default 10, larger `limit` values clamp to 50 with a notice unless strict limits are enabled), continued with `next_cursor`; each hit is one indicator with a `dataset_id` per frequency, coverage years, `n_ref_area`, `last_update`, and `has_aggregates`, and `facets` count the whole match set
- An unrecognized `database`, `subject`, `breakdown`, or `measure` code fails as `unknown_filter_code`

---

### `ilostat_describe_indicator` <sub>tool</sub>

- One `dataset_id` (`UNE_DEAP_SEX_AGE_RT_A`) or a bare indicator code, which describes every frequency; an unknown code returns `found: false` with `guidance`
- Definition, `unit` and its `multiplier`, frequency variants, `breakdowns` (sex codes, plus `classif1` / `classif2` codes with totals marked `is_total`), `default_slice`, covered `ref_areas`, `basis_rule`, and the first 20 `related_datasets` with `related_total`
- When the SDMX API can't answer, `structure_status` is `unavailable` and breakdowns and areas are absent rather than the call failing; the unit keeps the catalog's labels. A failed lookup is remembered for a minute per indicator, so calls during an SDMX outage degrade at once

---

### `ilostat_query_indicator` <sub>tool</sub>

- Up to 100 `dataset_ids`; the first 3 distinct datasets are queried and the rest come back as `remaining_dataset_ids` for another call. Filter by `ref_areas` (up to 300) and/or an `area_group`, `sex`, `classif1`, `classif2`, `sources`, and period: one exact `time`, a `time_from` / `time_to` year window, `latest_only`, or both
- `latest_only` keeps each series' own latest period; a request whose full history is too large to read in one call falls back to the latest period per area and dataset, and `applied_filters.latest_mode` and the notice say so. The fallback is remembered for `ILOSTAT_CACHE_TTL_SECONDS`, so later pages and repeat calls of that request go straight to it
- `source_selection` is `best` by default, `all`, or `secondary`; rows carry `source`, `obs_status`, `notes`, and `basis`, decoded in `legend`, and `applied_filters` echoes every parameter sent
- Use `limit` (default 50, cap 5,000) and `offset` to page through rows. Continue with `next_offset`. Near the row ceiling, follow the notice to reduce `limit` or narrow the request. On the first page with dataframes enabled, a result above `ILOSTAT_PREVIEW_CHARS` stages in full for SQL if it fits `ILOSTAT_MAX_ROWS`.
- A filtered result past the row ceiling stays unstaged. The server reads one extra row to detect overflow, so `row_count` is a lower bound while `summary.complete` is false. Narrow the filters to reach later rows. Only complete responses of up to 5,000 rows are cached.
- When the result was read to its end (`summary.complete`), `summary.areas_without_rows` names every requested area that returned no rows, per dataset, as `not_covered` (outside the dataset's area list) or `no_rows`, and the notice says the same

---

### `ilostat_get_country_profile` <sub>tool</sub>

- One `ref_area` with annual data, an ISO3 country (`KEN`) or an X-coded aggregate (`X01` World, regions, income groups), and `sex` (`SEX_T` by default, `SEX_M`, or `SEX_F`)
- Nine headline indicators (labour force participation, employment-to-population ratio, unemployment, youth unemployment, youth NEET, informal employment, employment, labour income share, working poverty), each with its latest `reported` value for that slice and, separately, its latest non-projected `modelled` estimate
- A missing reported value stays missing and is listed in `reported_missing`; aggregates carry modelled values only

---

### `ilostat_compare_geographies` <sub>tool</sub>

- One `dataset_id` and one slice (`sex`, `classif1`, `classif2`, defaulting to the dataset's totals); areas from `ref_areas` (up to 300), an `area_group`, or both, and at least one is required
- `period` puts every area at one period; without it, each area gets its latest value within `lookback_years` (default 10), projections excluded unless `include_projections`; `change_years` (1–30) adds each value's change over that span
- A change carries the earlier value's source, basis, status, and notes, with `source_changed`, `basis_changed`, and `break_in_series` flags; the notice counts the changes that are not like-for-like
- Rows carry `rank`, `value`, `period`, `basis`, and `source`; areas without a value land in `missing` with a `reason`, and `comparability` reports `mixed_periods`, `basis_counts`, and `distinct_sources`
- Areas come back `limit` (default 50) at a time from `offset` in the `sort` order, continued by `next_offset`; ranks, `missing`, and `comparability` cover every area on every page, and a first page whose comparison passes the staging threshold (`ILOSTAT_PREVIEW_CHARS`) also stages in full as a `df_<id>` `dataframe`

---

### `ilostat_list_reference` <sub>tool</sub>

- `topic`: `ref_areas`, `area_groups`, `databases`, `subjects`, `sexes`, `classifications`, `classification_types`, `sources`, `obs_status`, `notes`, or `frequencies`
- A text `filter` or up to 100 exact `codes` (misses in `not_found`; exact `area_groups` lookups list member countries); `ref_area` narrows `sources`, and `classification_type` narrows `classifications`
- Up to 500 entries per page (default 50), continued with `next_cursor`. Larger `limit` values clamp to 500 with a notice unless strict limits are enabled.

---

### `ilostat_dataframe_describe` <sub>tool</sub>

- Pass one `df_XXXXX_XXXXX`, or omit `name` to list every staged dataframe, newest first (listing is off under HTTP with auth `none`; use the exact name)
- Each entry carries the producing `source_tool` and its `query_params`, `datasets`, `coverage`, `basis_counts`, `attribution`, `created_at` / `expires_at`, `row_count`, and the `column_schema` to write SQL against
- Each dataset keeps its full unit beside `unit`: `unit_measure`, `unit_type`, `unit_type_label`, `unit_multiplier`, and `unit_multiplier_label`; values are never rescaled

---

### `ilostat_dataframe_query` <sub>tool</sub>

- One DuckDB `SELECT` (joins, aggregates, window functions, CTEs) over `df_<id>` tables, up to 20,000 characters; writes, DDL, multi-statement SQL, file references and file-reading functions, engine-setting reads, and system catalogs are rejected
- `row_limit` defaults to 1,000 and is capped at 10,000. A lower `CANVAS_DEFAULT_ROW_LIMIT` lowers the cap and, if necessary, the default. `preview` defaults to the applied `row_limit` and can be smaller, including zero. Inline rows also stop at `ILOSTAT_PREVIEW_CHARS`. Check `applied_limits` and `row_count_capped` for the bounds used.
- BIGINT values arrive as strings. Integer division (`//`) and remainder (`%`) by zero fail in DuckDB 2. Use `TRY(a // b)` or `TRY(a % b)` to return `NULL` for those rows.
- `register_as` stores the full result as a new dataframe with a fresh TTL; a result over 1,000,000 rows fails as `register_as_too_large`, and `evicted` names any older dataframes dropped to make room

---

### `ilostat_dataframe_drop` <sub>tool</sub>

- Drops one staged dataframe by `name` before its TTL; idempotent, with `dropped: false` when nothing matched
- Listed only when `ILOSTAT_DATAFRAME_DROP_ENABLED=true` and dataframes are on; it is the only destructive tool

## Features

Built on [`@cyanheads/mcp-ts-core`](https://github.com/cyanheads/mcp-ts-core): stdio and Streamable HTTP transports, pluggable auth (`none` / `jwt` / `oauth`), swappable storage (`in-memory`, `filesystem`, `Supabase`, `Cloudflare KV/R2/D1`), structured logging with optional OpenTelemetry tracing.

ILOSTAT-specific:

- Two keyless ILO APIs: the ILOSTAT data API serves the catalog, the code dictionaries, and observations; the ILO SDMX API serves each dataset's breakdown codes, default slice, covered areas, and unit labels (the unit itself comes from the catalog)
- The catalog and code dictionaries are held in memory and rechecked every `ILOSTAT_CATALOG_REFRESH_HOURS`; every code a tool takes is validated against them before a request goes upstream
- A request pacer per upstream host; a 429 or challenge page reaches the caller as a retryable `upstream_busy` carrying `retryAfter`. Data responses of up to 5,000 rows are cached for `ILOSTAT_CACHE_TTL_SECONDS`
- Dataframes on by default: a query or comparison whose first page finds it larger than `ILOSTAT_PREVIEW_CHARS` stages in full as a DuckDB `df_<id>` table that lives for `ILOSTAT_DATASET_TTL_SECONDS`, up to 1,000,000 rows in 100 dataframes per tenant (older ones are evicted and named in `evicted`). With `CANVAS_PROVIDER_TYPE=none`, or in the `.mcpb` bundle (no DuckDB binding), results page with `next_offset` and the notice says they are not staged
- ILOSTAT data and metadata are published under the ILO Open Access policy as [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); every data response carries an `attribution` to keep with the numbers

Agent-friendly output:

- Basis on every value: each row is `reported`, `modelled_estimate`, or `projection`, and results carry `basis_counts`. The country profile returns reported and modelled values in separate fields and never fills one from the other
- Provenance and decoding: rows keep `source`, `obs_status`, and note codes with a `legend` that decodes them, and query and comparison responses echo `applied_filters`, defaults included
- Misses as data: an unknown dataset returns `found: false` with `guidance`, and compared areas without a value land in `missing` with a typed `reason`
- Typed errors: failures carry a reason (`unknown_code`, `request_too_broad`, `upstream_busy`, …) and a recovery hint

## Getting started

### Public Hosted Instance

A public instance is available at `https://ilostat.caseyjhand.com/mcp` — no installation required. Point any MCP client at it via Streamable HTTP:

```json
{
  "mcpServers": {
    "ilostat-mcp-server": {
      "type": "streamable-http",
      "url": "https://ilostat.caseyjhand.com/mcp"
    }
  }
}
```

Every caller of the hosted instance shares one request pacer per ILO API and one dataframe workspace, so `ilostat_dataframe_describe` takes a table's exact name there; listing is off.

### Self-Hosted / Local

Add the following to your MCP client configuration file.

```json
{
  "mcpServers": {
    "ilostat-mcp-server": {
      "type": "stdio",
      "command": "bunx",
      "args": ["@cyanheads/ilostat-mcp-server@latest"],
      "env": {
        "MCP_TRANSPORT_TYPE": "stdio",
        "MCP_LOG_LEVEL": "info"
      }
    }
  }
}
```

Or with npx (no Bun required):

```json
{
  "mcpServers": {
    "ilostat-mcp-server": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@cyanheads/ilostat-mcp-server@latest"],
      "env": {
        "MCP_TRANSPORT_TYPE": "stdio",
        "MCP_LOG_LEVEL": "info"
      }
    }
  }
}
```

Or with Docker:

```json
{
  "mcpServers": {
    "ilostat-mcp-server": {
      "type": "stdio",
      "command": "docker",
      "args": ["run", "-i", "--rm", "-e", "MCP_TRANSPORT_TYPE=stdio", "ghcr.io/cyanheads/ilostat-mcp-server:latest"]
    }
  }
}
```

For Streamable HTTP, set the transport and start the server:

```sh
MCP_TRANSPORT_TYPE=http MCP_HTTP_PORT=3010 bun run start:http
# Server listens at http://localhost:3010/mcp
```

### Prerequisites

- [Bun v1.4.4](https://bun.sh/) or higher (or Node.js v24+).
- No API key or account: both ILO APIs are open.

### Installation

1. **Clone the repository:**

```sh
git clone https://github.com/cyanheads/ilostat-mcp-server.git
```

2. **Navigate into the directory:**

```sh
cd ilostat-mcp-server
```

3. **Install dependencies:**

```sh
bun install
```

4. **Configure environment:**

```sh
cp .env.example .env
# every variable is optional; see Configuration below
```

## Configuration

| Variable | Description | Default |
|:---|:---|:---|
| `ILOSTAT_CATALOG_REFRESH_HOURS` | Hours between catalog refresh checks (1–168). | `6` |
| `ILOSTAT_CLAMP_LIMITS` | Cap oversized search, reference and indicator page sizes, SQL `row_limit` and `preview`. Successful calls name each adjustment in a notice. The `ilostat.limit.clamped` counter records every adjustment, even when the logger groups repeated messages. Set `false` to reject excess counts. | `true` |
| `ILOSTAT_MAX_ROWS` | Ceiling on the rows one query reads or stages (1,000–1,000,000); a filtered result past it is paged but not staged, an unfiltered request estimated above it is refused with `request_too_broad`, and a page reaching past it fails as `result_too_large`. | `500000` |
| `ILOSTAT_PREVIEW_CHARS` | Staging trigger in serialized characters (at least 1,000): a query or comparison whose first page finds its result past it is staged as a dataframe. Query and compare pages are bounded by `limit`; also the inline row budget of `ilostat_dataframe_query`. | `40000` |
| `ILOSTAT_CACHE_TTL_SECONDS` | Seconds an upstream data response of up to 5,000 rows stays cached, and a read that fell back to a narrower request is remembered; `0` disables the cache. | `900` |
| `ILOSTAT_DATASET_TTL_SECONDS` | Per-table TTL for staged dataframes, in seconds (at least 60). | `86400` |
| `ILOSTAT_DATAFRAME_DROP_ENABLED` | Set `true` to expose `ilostat_dataframe_drop`. | `false` |
| `CANVAS_PROVIDER_TYPE` | DataCanvas engine for staged dataframes: `duckdb`, or `none` to turn dataframes and the three dataframe tools off. | `duckdb` |
| `MCP_TRANSPORT_TYPE` | Transport: `stdio` or `http`. | `stdio` |
| `MCP_HTTP_PORT` | HTTP server port. | `3010` |
| `MCP_SESSION_MODE` | HTTP session mode: `stateless`, `stateful`, or `auto`. | `stateless` |
| `MCP_AUTH_MODE` | Authentication: `none`, `jwt`, or `oauth`. | `none` |
| `MCP_LOG_LEVEL` | Log level (`debug`, `info`, `warning`, `error`, etc.). | `info` |
| `LOGS_DIR` | Directory for log files (Node.js only). | `<app-root>/logs` |
| `STORAGE_PROVIDER_TYPE` | Storage backend: `in-memory`, `filesystem`, `supabase`, `cloudflare-kv/r2/d1`. | `in-memory` |
| `OTEL_ENABLED` | Enable [OpenTelemetry](https://github.com/cyanheads/mcp-ts-core/tree/main/docs/telemetry). | `false` |
| `MCP_USAGE_REPORTING` | **Off unless set to `true`.** Opt in to a daily summary of tool-call counts, failure types, and latency, sent to the server's author. Never includes argument values, results, or error messages. Respects `DO_NOT_TRACK`. See [Usage reports](#usage-reports). | unset (off) |

See [`.env.example`](./.env.example) for the full list of optional overrides.

### Usage reports

Usage reports are **off by default**. Set `MCP_USAGE_REPORTING=true` to opt in. A nonblank `DO_NOT_TRACK` value other than `0`, `false`, `no`, or `off` keeps reports off.

Once a day and at shutdown, the server sends tool-call counts, failure types, latency, server and runtime versions, OS, and CPU architecture to `https://telemetry.cyanheads.com/v1/reports`. Reports identify the installation by a keyed hash of a random ID. They never include argument values, results, error messages, environment values, or hostnames. Set `MCP_USAGE_REPORTING_ENDPOINT` to use your own receiver. [Full report format](https://github.com/cyanheads/mcp-ts-core/blob/main/framework-skills/api-telemetry/SKILL.md#usage-reports).

## Running the server

### Local development

- **Build and run the production version**:

  ```sh
  # One-time build
  bun run rebuild

  # Run the built server
  bun run start:http
  # or
  bun run start:stdio
  ```

- **Run checks and tests**:
  ```sh
  bun run devcheck  # Lints, formats, type-checks, and more
  bun run test      # Runs the test suite
  ```

## Project structure

| Directory | Purpose |
|:---|:---|
| `src/index.ts` | `createApp()` entry point. Turns dataframes on by default, registers the tools, starts the catalog load. |
| `src/config` | Server-specific environment variable parsing and validation with Zod. |
| `src/mcp-server/tools` | Tool definitions (`*.tool.ts`) and the input and rendering helpers they share. Nine tools. |
| `src/services/rplumber`, `src/services/sdmx` | Clients for the ILOSTAT data API and the ILO SDMX API, on the paced, retried HTTP layer in `src/services/upstream`. |
| `src/services/catalog` | In-memory catalog snapshot, indicator search, reference listings, paging. |
| `src/services/structure` | Per-indicator SDMX structure, cached. |
| `src/services/observations` | Request validation, size preflight, row decoding, comparisons, response cache. |
| `src/services/profile` | Headline country profile. |
| `src/services/basis` | Rules classing each value as reported, modelled estimate, or projection. |
| `src/services/canvas-bridge` | DataCanvas adapter: `df_<id>` staging, provenance, SQL, drop. |
| `skills/ilostat-guide/` | Published agent skill, served over MCP as `skill://ilostat-guide/SKILL.md`. |
| `tests/` | Vitest suite mirroring `src/`, with recorded upstream fixtures. |

## Development guide

See [`CLAUDE.md`](./CLAUDE.md) for development guidelines and architectural rules. The short version:

- Handlers throw, framework catches — no `try/catch` in tool logic
- Use `ctx.log` for logging, `ctx.state` for storage
- Register new tools in `buildToolDefinitions()` in `src/mcp-server/tools/definitions/index.ts`
- Wrap external API calls: validate raw → normalize to domain type → return output schema; never fabricate missing fields

## Contributing

Issues are welcome. Run checks and tests before submitting:

```sh
bun run devcheck
bun run test
```

## License

This project is licensed under the Apache 2.0 License. See the [LICENSE](./LICENSE) file for details. The ILOSTAT data the tools return belongs to the International Labour Organization and is published under CC BY 4.0; cite ILOSTAT and the dataset ID.
