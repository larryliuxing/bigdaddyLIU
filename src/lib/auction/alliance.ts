export type AuctionAlliance = "one" | "two";

export const AUCTION_ALLIANCES: Array<{
  value: AuctionAlliance;
  label: string;
}> = [
  { value: "one", label: "一盟" },
  { value: "two", label: "二盟" },
];

export function normalizeAlliance(value: unknown): AuctionAlliance | null {
  if (value === "one" || value === "1" || value === "一盟") return "one";
  if (value === "two" || value === "2" || value === "二盟") return "two";
  return null;
}

export function allianceLabel(
  value: AuctionAlliance | null | undefined,
): string | null {
  return AUCTION_ALLIANCES.find((item) => item.value === value)?.label ?? null;
}

/** Next new lot starts on the previous lot's alliance. */
export function defaultAuctionAlliance(
  previous: AuctionAlliance | null | undefined,
): AuctionAlliance {
  return previous === "two" ? "two" : "one";
}
