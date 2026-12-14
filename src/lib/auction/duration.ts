/** Planned auction length. Last-minute bids may run a lot past this. */
export const MIN_AUCTION_DURATION_MINUTES = 5;
export const MAX_AUCTION_DURATION_MINUTES = 12 * 60;

export const AUCTION_DURATION_RANGE_ERROR = "时长需在 5 分钟到 12 小时之间";

export function auctionDurationError(minutes: number): string | null {
  if (
    !Number.isFinite(minutes) ||
    minutes < MIN_AUCTION_DURATION_MINUTES ||
    minutes > MAX_AUCTION_DURATION_MINUTES
  ) {
    return AUCTION_DURATION_RANGE_ERROR;
  }
  return null;
}
