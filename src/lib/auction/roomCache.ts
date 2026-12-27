import type { AuctionRoomState } from "@/lib/types";

const LITE_ROOM_TTL_MS = 400;

type LiteRoomCache = {
  sessionId: number | null;
  viewerMemberId: number | undefined;
  at: number;
  state: AuctionRoomState;
};

let liteRoomCache: LiteRoomCache | null = null;

export function invalidateLiteRoomCache() {
  liteRoomCache = null;
}

export function readLiteRoomCache(
  sessionId: number | null,
  viewerMemberId: number | undefined,
): AuctionRoomState | null {
  if (!liteRoomCache) return null;
  if (Date.now() - liteRoomCache.at > LITE_ROOM_TTL_MS) {
    liteRoomCache = null;
    return null;
  }
  if (
    liteRoomCache.sessionId !== sessionId ||
    liteRoomCache.viewerMemberId !== viewerMemberId
  ) {
    return null;
  }
  return liteRoomCache.state;
}

export function writeLiteRoomCache(
  sessionId: number | null,
  viewerMemberId: number | undefined,
  state: AuctionRoomState,
) {
  liteRoomCache = {
    sessionId,
    viewerMemberId,
    at: Date.now(),
    state,
  };
}
