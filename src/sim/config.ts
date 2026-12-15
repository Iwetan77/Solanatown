/**
 * Every threshold that turns a number into a visual lives here, with the reason for it.
 * Pure constants only: no IO, no three.js.
 */

export const GHOST = {
  /** A pool with less than this much liquidity can't absorb a small sell without wrecking the price. */
  liquidityFloorUsd: 1_000,
  /** Liquidity down at least this much from the peak *we recorded* counts as collapsed. */
  collapseFraction: 0.8,
  /** Ignore collapse vs peak when the peak itself was tiny (noise between two dust values). */
  minPeakForCollapseUsd: 5_000,
  /** No real Solana pool holds this much; a larger reported reserve comes from self-priced pairs. */
  maxPlausibleLiquidityUsd: 2_000_000_000,
} as const;

export const RINGS = {
  /** Center ring: majors / large caps. FDV at or above this, or liquidity at or above centerLiquidityUsd. */
  centerFdvUsd: 250_000_000,
  centerLiquidityUsd: 5_000_000,
  /** Frontier: pools younger than this. */
  frontierAgeHours: 24,
} as const;

export const HEAT = {
  /**
   * heat ratio = hourly volume rate over the last hour ÷ hourly rate over the token's own 24h baseline
   * (h24/24, or h24/age when younger than 24h). 1.0 = normal for this token.
   */
  hotRatio: 3,
  /** Below this hourly volume, ratios are noise (a single $50 trade can look like 10×). */
  minH1VolumeUsd: 2_000,
  /** Ratios above this are clamped for visuals only (raw value still shown in tooltips). */
  maxVisualRatio: 12,
} as const;

export const CRACKS = {
  /** top-10 holder share (%) → crack level 0..3 */
  levels: [30, 50, 70] as const,
} as const;

export const HEIGHT = {
  /** height = log10(liquidity) mapped from [minLog, maxLog] to [min, max] world units. */
  minLog: 3,
  maxLog: 8,
  min: 1.0,
  max: 3.4,
} as const;

export const VILLAGERS = {
  max: 400,
} as const;
