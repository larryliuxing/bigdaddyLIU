import {
  attachPinkRoomFields,
  getAuctionSettings,
  getDividendReport,
  getMemberById,
  getPublicAuctionSession,
  getSessionById,
  isDividendsCalculated,
  listPaidWinnerKeys,
  listBids,
  listDividends,
  listEvents,
  listItems,
  listMembers,
  mapLeadingBidders,
  attachPriceCapRoomFields,
  mapPriceStatsByNames,
  maybeAutoProgress,
  normalizeItemNameKey,
} from "@/lib/db";
import {
  ANONYMOUS_BIDDER,
  maskAuctionEventMessage,
} from "./bidderPrivacy";
import type { AuctionItem, AuctionRoomState } from "@/lib/types";
import {
  itemClockIso,
  parseEndMs,
  remainingSeconds as remainingFromEndMs,
  roomRemainingFromItems,
} from "./itemClock";
import { isPinkAuction } from "./pink";
import { nextBidFloor } from "./priceCap";
import {
  readLiteRoomCache,
  writeLiteRoomCache,
} from "./roomCache";

export type BuildRoomOptions = {
  /**
   * When true, omit base64 item images and dividend roster details.
   * Used for bid responses and live polling so updates stay fast.
   */
  lite?: boolean;
  /** Override roster loading (bootstrap needs rosters without images). */
  includeDividends?: boolean;
  /** Override historical price-stat loading. */
  includePriceStats?: boolean;
  /** Include persisted dividend report. Default: skip on lite polls. */
  includeDividendReport?: boolean;
  /** Member viewing the room (for myVote / myRoll). */
  viewerMemberId?: number;
  /** Include base64 screenshots. Default false — use /api/auction/item-image. */
  includeImages?: boolean;
};

function withLeadingBidders(
  items: AuctionItem[],
  leaders: Map<
    number,
    { memberId: number; memberName: string; amount: number }
  >,
): AuctionItem[] {
  return items.map((item) => {
    const lead = leaders.get(item.id);
    return {
      ...item,
      leadingBidderId: lead?.memberId ?? null,
      leadingBidderName: lead?.memberName ?? null,
    };
  });
}

function anonymizeLiveItems<T extends AuctionItem>(items: T[]): T[] {
  return items.map((item) => ({
    ...item,
    leadingBidderName: item.leadingBidderId ? ANONYMOUS_BIDDER : null,
    winnerName: item.winnerMemberId ? ANONYMOUS_BIDDER : item.winnerName,
    standingBids: item.standingBids?.map((bid) => ({
      ...bid,
      memberName: ANONYMOUS_BIDDER,
    })),
    rolls: item.rolls?.map((row) => ({
      ...row,
      memberName: ANONYMOUS_BIDDER,
    })),
  }));
}

function withPriceStats(items: AuctionItem[]): AuctionItem[] {
  const statsMap = mapPriceStatsByNames(items.map((i) => i.name));
  return items.map((item) => ({
    ...item,
    priceStats: statsMap.get(normalizeItemNameKey(item.name)) ?? null,
  }));
}

let lastProgressAt = 0;
let lastProgressSessionId = 0;

function progressSession(sessionId: number) {
  const now = Date.now();
  if (
    sessionId === lastProgressSessionId &&
    now - lastProgressAt < 300
  ) {
    return getSessionById(sessionId);
  }
  lastProgressAt = now;
  lastProgressSessionId = sessionId;
  return maybeAutoProgress(sessionId);
}

function withFreshClocks(state: AuctionRoomState): AuctionRoomState {
  const nowMs = Date.now();
  const session = state.session;
  const clockedItems = state.items.map((item) => ({
    ...item,
    remainingSeconds: remainingFromEndMs(
      parseEndMs(itemClockIso(item, session?.endsAt)),
      nowMs,
    ),
  }));
  const activeItems = clockedItems.filter(
    (item) =>
      item.status === "active" ||
      item.status === "voting" ||
      item.status === "rolling",
  );
  let remainingSeconds = state.remainingSeconds;
  let remainingLabel = state.remainingLabel;
  if (session?.status === "live") {
    const roomClock = roomRemainingFromItems(
      clockedItems,
      session.endsAt,
      nowMs,
    );
    remainingSeconds = roomClock.remainingSeconds;
    remainingLabel = roomClock.remainingLabel;
  } else if (session?.status === "scheduled" && session.scheduledStart) {
    remainingLabel = "距开始";
    remainingSeconds = Math.max(
      0,
      Math.floor(
        (new Date(session.scheduledStart).getTime() - nowMs) / 1000,
      ),
    );
  }
  return {
    ...state,
    items: clockedItems,
    activeItems,
    activeItem:
      clockedItems.find(
        (item) =>
          item.status === "active" ||
          item.status === "voting" ||
          item.status === "rolling",
      ) ?? null,
    remainingSeconds,
    remainingLabel,
    serverNow: new Date(nowMs).toISOString(),
  };
}

export function buildRoomState(
  sessionId?: number,
  options: BuildRoomOptions = {},
): AuctionRoomState {
  const lite = Boolean(options.lite);
  const cacheable =
    lite &&
    options.includeDividends !== true &&
    options.includePriceStats !== true &&
    options.includeDividendReport !== true &&
    !options.includeImages;
  const settings = getAuctionSettings();
  let session = sessionId
    ? getSessionById(sessionId)
    : getPublicAuctionSession();

  if (session) {
    session = progressSession(session.id) ?? session;
  }

  if (cacheable) {
    const cached = readLiteRoomCache(session?.id ?? null, options.viewerMemberId);
    if (cached && cached.session?.status === session?.status) {
      return withFreshClocks(cached);
    }
  }

  const ended = session?.status === "ended";
  const includeDividends = options.includeDividends ?? !lite;
  const includePriceStats = options.includePriceStats ?? !lite;
  const includeDividendReport = options.includeDividendReport ?? !lite;

  const itemsRaw = session
    ? listItems(session.id, {
        includeImages: Boolean(options.includeImages),
        includeDividends,
      })
    : [];

  const leaders = session ? mapLeadingBidders(session.id) : new Map();
  const bidderItems = withLeadingBidders(itemsRaw, leaders).map((item) =>
    attachPriceCapRoomFields(
      attachPinkRoomFields(item, options.viewerMemberId),
      options.viewerMemberId,
    ),
  );
  const items = includePriceStats ? withPriceStats(bidderItems) : bidderItems;
  const nowMs = Date.now();
  const clockedItems = items.map((item) => ({
    ...item,
    remainingSeconds: remainingFromEndMs(
      parseEndMs(itemClockIso(item, session?.endsAt)),
      nowMs,
    ),
  }));
  const activeItems = clockedItems.filter(
    (i) =>
      i.status === "active" ||
      i.status === "voting" ||
      i.status === "rolling",
  );
  const activeItem = activeItems[0] ?? null;

  const minNextBids: Record<number, number> = {};
  for (const item of items.filter((i) => i.status === "active")) {
    if (isPinkAuction(item.quality)) {
      minNextBids[item.id] = item.bidMin ?? item.startPrice;
      continue;
    }
    const hasBids = leaders.has(item.id);
    minNextBids[item.id] = nextBidFloor({
      startPrice: item.startPrice,
      currentPrice: item.currentPrice,
      bidIncrement: item.bidIncrement,
      hasBids,
      priceCap: item.priceCap,
    });
  }
  for (const item of items) {
    if (
      item.status === "rolling" &&
      item.priceCap != null &&
      !isPinkAuction(item.quality)
    ) {
      minNextBids[item.id] = item.priceCap;
    }
  }

  let remainingSeconds: number | null = null;
  let remainingLabel = "本场剩余";
  if (session?.status === "live") {
    const roomClock = roomRemainingFromItems(
      clockedItems,
      session.endsAt,
      nowMs,
    );
    remainingSeconds = roomClock.remainingSeconds;
    remainingLabel = roomClock.remainingLabel;
  } else if (session?.status === "scheduled" && session.scheduledStart) {
    remainingLabel = "距开始";
    remainingSeconds = Math.max(
      0,
      Math.floor(
        (new Date(session.scheduledStart).getTime() - Date.now()) / 1000,
      ),
    );
  }

  const dividendsCalculated = session
    ? isDividendsCalculated(session.id)
    : false;

  const hideBidderNames = session != null && session.status !== "ended";
  let publicItems = clockedItems;
  let publicEvents = session ? listEvents(session.id, 120) : [];
  let publicBids = session ? listBids(session.id, 20) : [];
  if (hideBidderNames) {
    const selfName =
      options.viewerMemberId != null
        ? (getMemberById(options.viewerMemberId)?.name ?? null)
        : null;
    const rosterNames = listMembers({ includeExited: true }).map(
      (member) => member.name,
    );
    publicItems = anonymizeLiveItems(clockedItems);
    publicEvents = publicEvents.map((event) => ({
      ...event,
      message: maskAuctionEventMessage(event.message, rosterNames, selfName),
    }));
    publicBids = publicBids.map((bid) => ({
      ...bid,
      memberName: ANONYMOUS_BIDDER,
    }));
  }

  const roomState: AuctionRoomState = {
    settings,
    session,
    items: publicItems,
    activeItems: publicItems.filter(
      (item) =>
        item.status === "active" ||
        item.status === "voting" ||
        item.status === "rolling",
    ),
    activeItem:
      publicItems.find(
        (item) =>
          item.status === "active" ||
          item.status === "voting" ||
          item.status === "rolling",
      ) ?? null,
    minNextBids,
    minNextBid: activeItem ? (minNextBids[activeItem.id] ?? null) : null,
    recentEvents: publicEvents,
    recentBids: publicBids,
    serverNow: new Date().toISOString(),
    remainingSeconds,
    remainingLabel,
    dividends: ended && session && includeDividendReport
      ? listDividends(session.id)
      : [],
    dividendsCalculated,
    dividendReport:
      session && ended && includeDividendReport
        ? getDividendReport(session.id)
        : null,
    paidWinnerKeys: session && ended ? listPaidWinnerKeys(session.id) : [],
  };
  if (cacheable) {
    writeLiteRoomCache(session?.id ?? null, options.viewerMemberId, roomState);
  }
  return roomState;
}
