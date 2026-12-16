/** How long a price-cap roll stays open when nobody rolls 100. */
export const PRICE_CAP_ROLL_SECONDS = 90;

/**
 * Lowest bid the room should offer. A bid may jump straight to the cap.
 * When the normal increment would pass the cap, the next bid is the cap.
 */
export function nextBidFloor(input: {
  startPrice: number;
  currentPrice: number;
  bidIncrement: number;
  hasBids: boolean;
  priceCap: number | null;
}): number {
  const normal = input.hasBids
    ? input.currentPrice + input.bidIncrement
    : input.startPrice;
  const cap = input.priceCap;
  if (cap == null) return normal;
  if (input.currentPrice >= cap - 1e-9) return cap;
  return Math.min(normal, cap);
}

/** Independent 1–100. Same number may be rolled by different people. */
export function rollDie(random: () => number = Math.random): number {
  const points = 1 + Math.floor(random() * 100);
  if (points < 1) return 1;
  if (points > 100) return 100;
  return points;
}
