export type AuctionHallColor = "all" | "purple" | "pink" | "gold";
export type AuctionHallAlliance = "all" | "one" | "two";

/** Color, favorites, and alliance are chosen separately and applied together. */
export type AuctionHallFilter = {
  color: AuctionHallColor;
  starredOnly: boolean;
  alliance: AuctionHallAlliance;
};

export const EMPTY_HALL_FILTER: AuctionHallFilter = {
  color: "all",
  starredOnly: false,
  alliance: "all",
};

export type HallItem = {
  id: number;
  quality: string;
  alliance?: "one" | "two" | null;
};

/** Purple, pink (including special pink), and gold. Older colors count as purple. */
export function hallQuality(quality: string): "purple" | "pink" | "gold" {
  if (quality === "gold") return "gold";
  if (quality === "pink" || quality === "special_pink") return "pink";
  return "purple";
}

/**
 * Color, favorites, and alliance together, then pinned stars first.
 * `starredIds` is newest-first, so the star just tapped sits at the top.
 * Unstarred items keep their original order.
 */
export function filterAuctionHallItems<T extends HallItem>(
  items: readonly T[],
  filter: AuctionHallFilter,
  starredIds: readonly number[],
): T[] {
  const stars = new Set(starredIds);
  const filtered = items.filter((item) => {
    if (filter.color !== "all" && hallQuality(item.quality) !== filter.color) {
      return false;
    }
    if (filter.starredOnly && !stars.has(item.id)) return false;
    if (filter.alliance !== "all" && item.alliance !== filter.alliance) {
      return false;
    }
    return true;
  });
  const rank = new Map(starredIds.map((id, index) => [id, index]));
  return filtered
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const ra = rank.has(a.item.id) ? rank.get(a.item.id)! : Number.MAX_SAFE_INTEGER;
      const rb = rank.has(b.item.id) ? rank.get(b.item.id)! : Number.MAX_SAFE_INTEGER;
      if (ra !== rb) return ra - rb;
      return a.index - b.index;
    })
    .map((row) => row.item);
}

const STORAGE_PREFIX = "auction-hall-stars:";

export function auctionStarStorageKey(sessionId: number, memberId: number) {
  return `${STORAGE_PREFIX}${sessionId}:${memberId}`;
}

export function readAuctionStars(sessionId: number, memberId: number): number[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(auctionStarStorageKey(sessionId, memberId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is number => Number.isInteger(id) && id > 0);
  } catch {
    return [];
  }
}

export function writeAuctionStars(
  sessionId: number,
  memberId: number,
  ids: readonly number[],
) {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(
    auctionStarStorageKey(sessionId, memberId),
    JSON.stringify(ids),
  );
}
