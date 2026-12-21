/**
 * @fileoverview Count validation and clamp telemetry for paged tools and SQL.
 * @module mcp-server/tools/count-input
 */
import { type Context, z } from '@cyanheads/mcp-ts-core';
import { createCounter } from '@cyanheads/mcp-ts-core/utils';
import { getServerConfig } from '@/config/server-config.js';

const clamps = createCounter(
  'ilostat.limit.clamped',
  'Requested counts reduced to an applied cap',
  '{field}',
);

/** .int() imposes a safe-integer ceiling even when every oversized count can be served. */
export function countInput(minimum: number, cap: number) {
  const schema = z
    .number()
    .min(minimum)
    .check((ctx) => {
      if (!Number.isInteger(ctx.value))
        ctx.issues.push({ code: 'invalid_type', expected: 'int', input: ctx.value });
    });
  return (getServerConfig().clampLimits ? schema : schema.max(cap)).meta({ type: 'integer' });
}

/** Resolve the policy only once the deployment configuration is available. */
export function pageLimit(unit: string, cap: number, defaultValue: number) {
  return z
    .lazy(() => countInput(1, cap).default(defaultValue))
    .describe(
      `${unit} per page, at most ${cap.toLocaleString('en-US')}. Larger counts are reduced with a notice unless the schema specifies a maximum.`,
    );
}

/** Record the requested value in the log only, keeping metric attributes bounded. */
export function applyLimit(
  ctx: Context,
  tool: string,
  field: 'limit' | 'row_limit' | 'preview',
  requested: number,
  cap: number,
) {
  if (requested <= cap) return requested;
  ctx.log.info('Applied count cap', { tool, field, requested, cap });
  clamps.add(1, { tool, field });
  return cap;
}
