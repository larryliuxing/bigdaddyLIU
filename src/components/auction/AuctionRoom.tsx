"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import type {
  AuctionItem,
  AuctionRoomState,
  SessionUser,
} from "@/lib/types";
import {
  formatCountdown,
  qualityMeta,
  formatBeijingDateTime,
  auctionItemStatusLabel,
} from "@/lib/auction/client";
import { DiceIcon, GavelIcon, StarIcon } from "@/components/Icons";
import { DanmakuToggle, useDanmakuOn } from "@/components/DanmakuTips";
import { DividendReportView } from "./DividendReportView";
import { AllianceTag } from "./AllianceTag";
import { AuctionResultsByWinner } from "./AuctionResultsByWinner";
import {
  AuctionItemLightbox,
  AuctionItemThumb,
  type AuctionItemViewerPayload,
} from "./AuctionItemImage";
import { ItemPriceStatsLine } from "./ItemPriceStatsLine";
import {
  ITEM_LAST_MINUTE_MS,
  itemClockIso,
  parseEndMs,
  remainingSeconds as remainingFromEndMs,
  roomRemainingFromItems,
} from "@/lib/auction/itemClock";
import { anonymousBidderLabel } from "@/lib/auction/bidderPrivacy";
import { isPinkAuction } from "@/lib/auction/pink";
import {
  parseFanfareKind,
  type BidFanfareTier,
} from "@/lib/auction/bidFanfare";
import { mergeAuctionRoom } from "@/lib/auction/mergeRoom";
import {
  EMPTY_HALL_FILTER,
  filterAuctionHallItems,
  readAuctionStars,
  writeAuctionStars,
  type AuctionHallFilter,
} from "@/lib/auction/hallFilter";

const BID_BURST: Record<BidFanfareTier, string[]> = {
  300: [
    "三百了",
    "有人认真看上这件了",
    "这价，坐直了",
    "开胃的一手",
    "后面还会有人加",
    "大厅里都看见了",
    "这件开始有价了",
  ],
  600: [
    "六百了，还有谁",
    "这件抢起来了",
    "手别松",
    "再往上就过千",
    "场子热了",
    "这成色，配这个价",
    "跟还是看着，自己选",
  ],
  1000: [
    "过千了",
    "这一下，全场都看见了",
    "上千的手笔",
    "这件要定了",
    "还有人跟吗",
    "价到这儿，不是随便看看",
    "要么跟上，要么看着他拿",
  ],
};

const LOT_GLOW = {
  purple: "#c084fc",
  pink: "#f9a8d4",
  gold: "#e3c56a",
} as const;

function metalButton(on: boolean): CSSProperties {
  return {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    minHeight: 32,
    padding: "6px 12px",
    borderRadius: 8,
    border: on ? "1px solid #ffe7a8" : "1px solid #e3c56a",
    background: on
      ? "linear-gradient(180deg, #ffe7a8, #e3c56a 55%, #a8842a)"
      : "linear-gradient(180deg, #5a4620 0%, #2c220e 58%, #161108)",
    color: on ? "#2a1c08" : "#ffe7a8",
    fontSize: 13,
    fontWeight: 700,
    lineHeight: 1,
    cursor: "pointer",
    boxShadow: "inset 0 1px 0 rgba(255,236,190,0.45), 0 2px 0 rgba(0,0,0,0.55)",
  };
}

function chipStyle(on: boolean): CSSProperties {
  return metalButton(on);
}

const BID_BUTTON: CSSProperties = {
  background: "#e23d4a",
  color: "#fff",
  border: "1px solid #ffb4ba",
  borderRadius: 12,
  padding: "12px 20px",
  fontSize: 14,
  fontWeight: 700,
  minWidth: 120,
  cursor: "pointer",
};

function reclockRoom(room: AuctionRoomState, nowMs: number): AuctionRoomState {
  const tickItem = (item: AuctionItem) => ({
    ...item,
    remainingSeconds: remainingFromEndMs(
      parseEndMs(itemClockIso(item, room.session?.endsAt)),
      nowMs,
    ),
  });
  const items = room.items.map(tickItem);
  const activeItems = room.activeItems.map(tickItem);
  let remainingSeconds = room.remainingSeconds;
  let remainingLabel = room.remainingLabel;
  if (room.session?.status === "live") {
    const clock = roomRemainingFromItems(items, room.session.endsAt, nowMs);
    remainingSeconds = clock.remainingSeconds;
    remainingLabel = clock.remainingLabel;
  } else if (room.session?.status === "scheduled" && room.session.scheduledStart) {
    remainingLabel = "距开始";
    remainingSeconds = Math.max(
      0,
      Math.floor(
        (Date.parse(room.session.scheduledStart) - nowMs) / 1000,
      ),
    );
  }
  return {
    ...room,
    items,
    activeItems,
    activeItem: room.activeItem ? tickItem(room.activeItem) : null,
    remainingSeconds,
    remainingLabel,
  };
}

function pollDelayMs(room: AuctionRoomState | null, offsetMs: number) {
  if (room?.session?.status !== "live") return 2500;
  const nowMs = Date.now() + offsetMs;
  let nearest = Number.POSITIVE_INFINITY;
  for (const item of room.activeItems ?? []) {
    const endMs = parseEndMs(itemClockIso(item, room.session.endsAt));
    if (endMs == null) continue;
    nearest = Math.min(nearest, Math.max(0, (endMs - nowMs) / 1000));
  }
  if (nearest <= 30) return 1000;
  if (nearest <= 60) return 1500;
  return 2500;
}

const DICE_BUTTON: CSSProperties = {
  display: "flex",
  width: "100%",
  minHeight: 34,
  alignItems: "center",
  justifyContent: "center",
  gap: 4,
  borderRadius: 10,
  border: "1px solid #c4895a",
  background: "#f4efe4",
  color: "#2a1c12",
  fontSize: 13,
  fontWeight: 800,
  cursor: "pointer",
  position: "relative",
  zIndex: 3,
  padding: "0 6px",
};

function LotHelpTip({ text }: { text: string }) {
  const [tip, setTip] = useState<{ left: number; top: number } | null>(null);

  function show(target: HTMLElement) {
    const rect = target.getBoundingClientRect();
    const width = 260;
    const left = Math.min(
      Math.max(8, rect.left),
      Math.max(8, window.innerWidth - width - 8),
    );
    setTip({ left, top: rect.bottom + 6 });
  }

  return (
    <span
      className="relative inline-flex"
      onMouseEnter={(event) => show(event.currentTarget)}
      onMouseLeave={() => setTip(null)}
    >
      <button
        type="button"
        aria-label="掷点说明"
        onFocus={(event) => show(event.currentTarget)}
        onBlur={() => setTip(null)}
        onClick={(event) => {
          if (tip) setTip(null);
          else show(event.currentTarget);
        }}
        style={{
          width: 18,
          height: 18,
          borderRadius: 999,
          border: "1px solid #e3c56a",
          background: "#2c220e",
          color: "#ffe7a8",
          fontSize: 12,
          fontWeight: 800,
          lineHeight: "16px",
          cursor: "help",
          padding: 0,
        }}
      >
        ?
      </button>
      {tip &&
        createPortal(
          <span
            role="tooltip"
            style={{
              position: "fixed",
              left: tip.left,
              top: tip.top,
              zIndex: 120,
              width: 260,
              padding: "8px 10px",
              borderRadius: 10,
              border: "1px solid #e3c56a",
              background: "#1a140c",
              color: "#ffe7a8",
              fontSize: 12,
              lineHeight: 1.45,
              boxShadow: "0 8px 20px rgba(0,0,0,0.45)",
              pointerEvents: "none",
            }}
          >
            {text}
          </span>,
          document.body,
        )}
    </span>
  );
}

const LOT_PLATE = {
  purple: ["#2c2440", "#16131f"],
  pink: ["#3a2434", "#181216"],
  gold: ["#3a3018", "#16140e"],
} as const;

function lotMaterial(
  tier: "purple" | "pink" | "gold",
  starred: boolean,
): CSSProperties {
  const tint = LOT_GLOW[tier];
  const [top, bottom] = LOT_PLATE[tier];
  return {
    position: "relative",
    overflow: "hidden",
    borderRadius: 16,
    padding: 10,
    border: `2px solid ${tint}`,
    background: `radial-gradient(88% 74% at 50% 102%, rgba(255,255,255,0.36), ${tint}aa 22%, rgba(255,255,255,0) 66%), linear-gradient(180deg, rgba(255,255,255,0.1), rgba(255,255,255,0) 14%), linear-gradient(180deg, ${top}, ${bottom})`,
    boxShadow: starred
      ? `inset 0 1px 0 rgba(255,255,255,0.4), 0 0 12px ${tint}aa, 0 0 28px ${tint}66, 0 14px 28px rgba(0,0,0,0.4)`
      : `inset 0 1px 0 rgba(255,255,255,0.28), 0 0 10px ${tint}88, 0 0 24px ${tint}44, 0 14px 28px rgba(0,0,0,0.4)`,
  };
}

const LOT_NAME: CSSProperties = {
  color: "#fffaf2",
  textShadow: "0 1px 2px rgba(0,0,0,0.95), 0 0 10px rgba(0,0,0,0.65)",
};

const LOT_COPY: CSSProperties = {
  color: "#fff8ea",
  fontWeight: 650,
  textShadow: "0 1px 0 #120e08, 0 1px 3px rgba(0,0,0,0.95)",
};

const LOT_PRICE: CSSProperties = {
  color: "#fff1c4",
  textShadow: "0 1px 0 #1a1206, 0 2px 4px rgba(0,0,0,0.95), 0 0 12px rgba(0,0,0,0.65)",
};

function itemStatusLabel(status: AuctionItem["status"]) {
  return auctionItemStatusLabel(status);
}

export function AuctionRoom({
  member,
  initialRoom = null,
}: {
  member: Extract<SessionUser, { type: "member" }> | null;
  initialRoom?: AuctionRoomState | null;
}) {
  const router = useRouter();
  const [room, setRoom] = useState<AuctionRoomState | null>(initialRoom);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [remaining, setRemaining] = useState<number | null>(
    initialRoom?.remainingSeconds ?? null,
  );
  const [bidDrafts, setBidDrafts] = useState<
    Record<number, { value: string; touched: boolean }>
  >({});
  const [biddingId, setBiddingId] = useState<number | null>(null);
  const [pinkBusy, setPinkBusy] = useState<number | null>(null);
  const [rollAskId, setRollAskId] = useState<number | null>(null);
  const clockOffsetRef = useRef(0);
  const roomRef = useRef<AuctionRoomState | null>(initialRoom);
  const lastBidAtRef = useRef(0);
  const [viewer, setViewer] = useState<AuctionItemViewerPayload | null>(null);
  const [hallFilter, setHallFilter] = useState<AuctionHallFilter>(EMPTY_HALL_FILTER);
  const [openDividends, setOpenDividends] = useState<number[]>([]);
  const [hallColumns, setHallColumns] = useState(1);
  const [starredIds, setStarredIds] = useState<number[]>([]);
  const [danmakuOn] = useDanmakuOn();
  const [danmaku, setDanmaku] = useState<
    Array<{
      id: string;
      text: string;
      top: number;
      delay: number;
      variant: "bid" | "high" | "peak";
    }>
  >([]);
  const staticItemsKeyRef = useRef(
    (initialRoom?.items ?? []).map((item) => item.id).join(","),
  );
  const staticSessionStatusRef = useRef<string | null>(
    initialRoom?.session?.status ?? null,
  );
  const lastEventIdRef = useRef(0);
  const eventsBootstrapped = useRef(false);
  const remainingActive = remaining != null;
  const LAST_MINUTE_SECONDS = ITEM_LAST_MINUTE_MS / 1000;
  const DANMAKU_MS = 12000;

  function pushDanmaku(
    text: string,
    key: string,
    variant: "bid" | "high" | "peak",
    top: number,
    delay = 0,
  ) {
    setDanmaku((prev) => [
      ...prev.filter((d) => d.id !== key).slice(-28),
      { id: key, text, top, variant, delay },
    ]);
    window.setTimeout(() => {
      setDanmaku((prev) => prev.filter((d) => d.id !== key));
    }, DANMAKU_MS + delay * 1000);
  }

  // A wave only when a bid crosses 300, 600, or 1000. Each tier has its own lines.
  useEffect(() => {
    const events = room?.recentEvents ?? [];
    if (!events.length) return;
    const maxId = Math.max(...events.map((e) => e.id));
    if (!eventsBootstrapped.current) {
      eventsBootstrapped.current = true;
      lastEventIdRef.current = maxId;
      return;
    }
    const fresh = events
      .filter((e) => e.id > lastEventIdRef.current)
      .sort((a, b) => a.id - b.id);
    lastEventIdRef.current = maxId;
    if (!danmakuOn) return;
    for (const ev of fresh) {
      const tier = parseFanfareKind(ev.kind);
      if (!tier) continue;
      const variant = tier === 1000 ? "peak" : tier === 600 ? "high" : "bid";
      const lines = [ev.message, ...BID_BURST[tier]];
      lines.forEach((text, index) => {
        pushDanmaku(
          text,
          `wave-${ev.id}-${index}`,
          variant,
          6 + ((index * 11) % 84),
          index * 0.22,
        );
      });
    }
  }, [room?.recentEvents, danmakuOn]);

  useEffect(() => {
    if (!danmakuOn) setDanmaku([]);
  }, [danmakuOn]);

  useEffect(() => {
    const update = () => {
      const width = window.innerWidth;
      setHallColumns(width >= 980 ? 3 : width >= 720 ? 2 : 1);
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  useEffect(() => {
    if (!danmakuOn || room?.session?.status !== "live") return;
    const tips = [
      "喜欢的东西可以点收藏，再用收藏筛选只看收藏的物品",
      "可以点紫色、粉色、金色，只看这一类拍品",
      "颜色、收藏、一盟二盟可以一起选，比如紫色加收藏再加一盟",
      "收藏后的物品会排到最上面",
    ];
    let index = 0;
    const showTip = () => {
      pushDanmaku(
        tips[index % tips.length],
        `tip-${Date.now()}-${index}`,
        "bid",
        16 + (index % 4) * 18,
      );
      index += 1;
    };
    showTip();
    const timer = window.setInterval(showTip, 10_000);
    return () => window.clearInterval(timer);
  }, [danmakuOn, room?.session?.status]);

  useEffect(() => {
    let alive = true;
    let timer: number | null = null;
    const liveRef = { current: false };

    const bootstrap = async () => {
      const res = await fetch(
        "/api/auction/session?sessions=0&bootstrap=1",
      );
      const data = await res.json();
      if (!alive || !res.ok) return null;
      liveRef.current = data.room?.session?.status === "live";
      staticItemsKeyRef.current = (data.room?.items ?? [])
        .map((item: AuctionItem) => item.id)
        .join(",");
      staticSessionStatusRef.current = data.room?.session?.status ?? null;
      const serverMs = Date.parse(data.room?.serverNow ?? "");
      if (Number.isFinite(serverMs)) {
        clockOffsetRef.current = serverMs - Date.now();
      }
      const clocked = reclockRoom(
        data.room as AuctionRoomState,
        Date.now() + clockOffsetRef.current,
      );
      roomRef.current = clocked;
      setRoom(clocked);
      setRemaining(clocked.remainingSeconds);
      return clocked;
    };

    const tick = async () => {
      const res = await fetch(
        "/api/auction/session?sessions=0&lite=1",
      );
      const data = await res.json();
      if (!alive || !res.ok) return;
      const nextKey = (data.room?.items ?? [])
        .map((item: AuctionItem) => item.id)
        .join(",");
      const nextStatus = data.room?.session?.status ?? null;
      if (
        nextKey !== staticItemsKeyRef.current ||
        nextStatus !== staticSessionStatusRef.current
      ) {
        await bootstrap();
        return;
      }
      liveRef.current = data.room?.session?.status === "live";
      const serverMs = Date.parse(data.room?.serverNow ?? "");
      if (Number.isFinite(serverMs)) {
        clockOffsetRef.current = serverMs - Date.now();
      }
      setRoom((prev) => {
        const merged = mergeAuctionRoom(prev, data.room);
        const clocked = reclockRoom(
          merged,
          Date.now() + clockOffsetRef.current,
        );
        roomRef.current = clocked;
        return clocked;
      });
      setRemaining(
        reclockRoom(
          data.room as AuctionRoomState,
          Date.now() + clockOffsetRef.current,
        ).remainingSeconds,
      );
    };

    const schedule = () => {
      timer = window.setTimeout(() => {
        void tick().finally(() => {
          if (alive) schedule();
        });
      }, pollDelayMs(roomRef.current, clockOffsetRef.current));
    };

    void bootstrap().finally(() => {
      if (alive) schedule();
    });

    return () => {
      alive = false;
      if (timer != null) window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    const liveRoom = remainingActive || room?.session?.status === "live";
    if (!liveRoom) return;
    const timer = window.setInterval(() => {
      const prev = roomRef.current;
      if (!prev) return;
      const clocked = reclockRoom(prev, Date.now() + clockOffsetRef.current);
      roomRef.current = clocked;
      setRoom(clocked);
      setRemaining(clocked.remainingSeconds);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [remainingActive, room?.session?.status]);

  const session = room?.session;
  const live = session?.status === "live";
  const waiting =
    !session || session.status === "draft" || session.status === "scheduled";
  const activeItems = room?.activeItems ?? [];
  const previewItems = waiting ? (room?.items ?? []) : [];
  const boardItems = live ? activeItems : previewItems;
  const visibleItems = useMemo(
    () => filterAuctionHallItems(boardItems, hallFilter, starredIds),
    [boardItems, hallFilter, starredIds],
  );
  const starredSet = useMemo(() => new Set(starredIds), [starredIds]);

  useEffect(() => {
    if (!member || !session?.id) return;
    setStarredIds(readAuctionStars(session.id, member.id));
  }, [member, session?.id]);

  function toggleStar(itemId: number) {
    if (!member || !session) return;
    setStarredIds((prev) => {
      const next = prev.includes(itemId)
        ? prev.filter((id) => id !== itemId)
        : [itemId, ...prev];
      writeAuctionStars(session.id, member.id, next);
      return next;
    });
  }

  function draftValue(item: AuctionItem) {
    const min = isPinkAuction(item.quality)
      ? (item.bidMin ?? item.startPrice)
      : (room?.minNextBids?.[item.id] ?? item.startPrice);
    const draft = bidDrafts[item.id];
    if (draft?.touched) return draft.value;
    return String(min);
  }

  async function placeBid(itemId: number) {
    if (Date.now() - lastBidAtRef.current < 1000) {
      setError("出价太快，请稍后再试");
      return;
    }
    lastBidAtRef.current = Date.now();
    setError("");
    setBiddingId(itemId);
    const target =
      activeItems.find((i) => i.id === itemId) ||
      ({ id: itemId, startPrice: 0 } as AuctionItem);
    const amount = Number(draftValue(target));
    const capReached =
      target.priceCap != null &&
      !isPinkAuction(target.quality) &&
      target.status === "rolling";

    // Optimistic local bump so the bidder sees the new price immediately.
    if (member && Number.isFinite(amount) && amount > 0 && !capReached) {
      const pink = isPinkAuction(target.quality);
      setRoom((prev) => {
        if (!prev) return prev;
        const patchItem = (item: AuctionItem) =>
          item.id !== itemId
            ? item
            : {
                ...item,
                currentPrice: pink
                  ? Math.max(item.currentPrice, amount)
                  : amount,
                leadingBidderId: member.id,
                leadingBidderName: anonymousBidderLabel(true),
                standingBids: pink
                  ? [
                      ...(item.standingBids ?? []).filter(
                        (bid) => bid.memberId !== member.id,
                      ),
                      {
                        memberId: member.id,
                        memberName: anonymousBidderLabel(true),
                        amount,
                      },
                    ].sort((a, b) => b.amount - a.amount || a.memberId - b.memberId)
                  : item.standingBids,
              };
        return {
          ...prev,
          items: prev.items.map(patchItem),
          activeItems: prev.activeItems.map(patchItem),
          activeItem: prev.activeItem
            ? patchItem(prev.activeItem)
            : null,
          minNextBids: {
            ...prev.minNextBids,
            [itemId]: pink
              ? (target.bidMin ?? target.startPrice)
              : amount +
                (prev.activeItems.find((i) => i.id === itemId)?.bidIncrement ??
                  target.bidIncrement ??
                  5),
          },
        };
      });
      setBidDrafts((prev) => ({
        ...prev,
        [itemId]: { value: "", touched: false },
      }));
    }

    try {
      const res = await fetch("/api/auction/bid", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemId, amount }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "出价失败");
        if (data.room) {
          const serverMs = Date.parse(data.room.serverNow ?? "");
          if (Number.isFinite(serverMs)) {
            clockOffsetRef.current = serverMs - Date.now();
          }
          setRoom((prev) => {
            const clocked = reclockRoom(
              mergeAuctionRoom(prev, data.room),
              Date.now() + clockOffsetRef.current,
            );
            roomRef.current = clocked;
            return clocked;
          });
          setRemaining(data.room.remainingSeconds);
          return;
        }
        const refresh = await fetch(
          "/api/auction/session?sessions=0&lite=1",
        );
        const refreshData = await refresh.json();
        if (refresh.ok) {
          setRoom((prev) => {
            const clocked = reclockRoom(
              mergeAuctionRoom(prev, refreshData.room),
              Date.now() + clockOffsetRef.current,
            );
            roomRef.current = clocked;
            return clocked;
          });
          setRemaining(refreshData.room.remainingSeconds);
        }
        return;
      }
      {
        const serverMs = Date.parse(data.room?.serverNow ?? "");
        if (Number.isFinite(serverMs)) {
          clockOffsetRef.current = serverMs - Date.now();
        }
        setRoom((prev) => {
          const clocked = reclockRoom(
            mergeAuctionRoom(prev, data.room),
            Date.now() + clockOffsetRef.current,
          );
          roomRef.current = clocked;
          return clocked;
        });
        setRemaining(data.room.remainingSeconds);
      }
      setToast(
        data.bid?.amount != null ? `你出价 ¥${data.bid.amount}` : "出价成功",
      );
      window.setTimeout(() => setToast(""), 1600);
    } finally {
      setBiddingId(null);
    }
  }

  async function votePink(itemId: number, candidateId: number) {
    setError("");
    setPinkBusy(itemId);
    try {
      const res = await fetch("/api/auction/pink", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "vote", itemId, candidateId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "投票失败");
        return;
      }
      setRoom((prev) => {
        const clocked = reclockRoom(
          mergeAuctionRoom(prev, data.room),
          Date.now() + clockOffsetRef.current,
        );
        roomRef.current = clocked;
        return clocked;
      });
      setToast("已投票（匿名）");
      window.setTimeout(() => setToast(""), 1600);
    } finally {
      setPinkBusy(null);
    }
  }

  async function rollPink(itemId: number) {
    setError("");
    setPinkBusy(itemId);
    try {
      const res = await fetch("/api/auction/pink", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "roll", itemId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "掷点失败");
        return;
      }
      setRoom((prev) => {
        const clocked = reclockRoom(
          mergeAuctionRoom(prev, data.room),
          Date.now() + clockOffsetRef.current,
        );
        roomRef.current = clocked;
        return clocked;
      });
      setToast(`掷出 ${data.points} 点`);
      window.setTimeout(() => setToast(""), 1800);
    } finally {
      setPinkBusy(null);
    }
  }

  return (
    <div className="app-shell">
      <div
        className="auction-frame"
        style={{ width: "min(100%, 1440px)", padding: "16px 12px 32px" }}
      >
        <div className="grid-bg" />

        <header className="relative z-10 mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span
              className="feature-icon !h-9 !w-9"
              style={{ background: "#3a1f1f" }}
            >
              <GavelIcon />
            </span>
            <h1 className="text-xl font-bold">拍卖</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <button
              type="button"
              className="btn-ghost"
              onClick={() => router.push(member ? "/home" : "/admin")}
            >
              返回导航
            </button>
            <span className="rounded-lg border border-[var(--border-soft)] px-2.5 py-1.5 text-[var(--text-muted)]">
              当前身份：{member?.name ?? "未登录"}
            </span>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => router.push("/auction/history")}
            >
              历史
            </button>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => router.push("/auction/dividends")}
            >
              分红公示
            </button>
          </div>
        </header>

        <section className="auction-lot auction-lot-quiet relative z-10 mb-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-baseline gap-2">
              <h2 className="text-sm font-medium">动态</h2>
              <span className="text-xs text-[var(--text-muted)]">可滚动回看</span>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {(live || session?.status === "scheduled") && (
                <span className="rounded-lg border border-[var(--border-soft)] px-2.5 py-1 text-sm tabular-nums">
                  {room?.remainingLabel ?? (live ? "本场剩余" : "距开始")}{" "}
                  <strong>{formatCountdown(remaining)}</strong>
                </span>
              )}
              <DanmakuToggle className="btn-ghost px-2.5 py-1 text-xs" />
            </div>
          </div>
          <ul
            className="auction-event-feed space-y-1 text-sm text-[var(--text-muted)]"
            style={{
              maxHeight: 116,
              overflowY: "auto",
              overscrollBehavior: "contain",
              paddingRight: 4,
            }}
          >
            {(room?.recentEvents ?? []).length === 0 && <li>暂无动态</li>}
            {(room?.recentEvents ?? []).map((ev) => (
              <li
                key={ev.id}
                className={
                  parseFanfareKind(ev.kind)
                    ? "font-medium text-[var(--accent-gold)]"
                    : undefined
                }
              >
                <span className="mr-2 text-xs opacity-70">
                  {new Date(ev.createdAt).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
                {ev.message}
              </li>
            ))}
          </ul>
        </section>

        {error && (
          <p className="relative z-10 mb-3 text-sm text-[var(--accent-crimson)]">
            {error}
          </p>
        )}

        <section className="relative z-10 space-y-3">
          {(live || waiting) && boardItems.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  ["all", "全部"],
                  ["purple", "紫"],
                  ["pink", "粉"],
                  ["gold", "金"],
                ] as const
              ).map(([id, label]) => {
                const on = hallFilter.color === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={on}
                    className={`auction-chip${on ? " is-on" : ""}`}
                    style={chipStyle(on)}
                    onClick={() =>
                      setHallFilter((prev) => ({ ...prev, color: id }))
                    }
                  >
                    {label}
                  </button>
                );
              })}
              {member && (
                <button
                  type="button"
                  aria-pressed={hallFilter.starredOnly}
                  className={`auction-chip${hallFilter.starredOnly ? " is-on" : ""}`}
                  style={chipStyle(hallFilter.starredOnly)}
                  onClick={() =>
                    setHallFilter((prev) => ({
                      ...prev,
                      starredOnly: !prev.starredOnly,
                    }))
                  }
                >
                  <span className="inline-flex items-center gap-1">
                    <StarIcon filled className="h-3.5 w-3.5" />
                    收藏
                  </span>
                </button>
              )}
              {(
                [
                  ["one", "一盟"],
                  ["two", "二盟"],
                ] as const
              ).map(([id, label]) => {
                const on = hallFilter.alliance === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={on}
                    className={`auction-chip${on ? " is-on" : ""}`}
                    style={chipStyle(on)}
                    onClick={() =>
                      setHallFilter((prev) => ({
                        ...prev,
                        alliance: prev.alliance === id ? "all" : id,
                      }))
                    }
                  >
                    {label}
                  </button>
                );
              })}
              {member && (
                <span className="text-xs text-[var(--text-muted)]">
                  颜色、收藏、战盟可以一起选
                </span>
              )}
            </div>
          )}
          {waiting && (
            <div className="auction-lot auction-lot-quiet px-4 py-4">
              <p className="text-lg font-medium">下一场尚未开拍</p>
              <p className="mt-1 text-sm text-[var(--text-muted)]">
                {session?.scheduledStart
                  ? `预约 ${formatBeijingDateTime(session.scheduledStart)} 北京时间。`
                  : "开始时间未定。"}
                拍品可以先看，开拍后才能出价。
              </p>
              {previewItems.length === 0 && (
                <p className="mt-3 text-sm text-[var(--text-muted)]">
                  本场还没有上架拍品
                </p>
              )}
            </div>
          )}

          {live && activeItems.length === 0 && (
            <div className="auction-lot auction-lot-quiet py-10 text-center text-[var(--text-muted)]">
              本场暂无竞拍中的拍品
            </div>
          )}

          {boardItems.length > 0 && visibleItems.length === 0 && (
            <div className="auction-lot auction-lot-quiet py-8 text-center text-sm text-[var(--text-muted)]">
              {hallFilter.starredOnly &&
              hallFilter.color === "all" &&
              hallFilter.alliance === "all"
                ? "还没有收藏。点拍品旁边的星，会排到最上面"
                : "没有符合当前筛选的拍品"}
            </div>
          )}

          <div
            className="auction-lot-grid"
            style={{
              display: "grid",
              gridTemplateColumns: `repeat(${hallColumns}, minmax(0, 1fr))`,
              gap: 10,
            }}
          >
          {visibleItems.map((item) => {
              const q = qualityMeta(item.quality);
              const min = room?.minNextBids?.[item.id] ?? item.startPrice;
              const isMine =
                member != null && item.leadingBidderId === member.id;
              const starred = starredSet.has(item.id);
              const lotTier =
                item.quality === "gold"
                  ? "gold"
                  : item.quality === "pink" || item.quality === "special_pink"
                    ? "pink"
                    : "purple";
              const capRoll =
                item.status === "rolling" &&
                item.priceCap != null &&
                !isPinkAuction(item.quality);
              const diceButton = capRoll ? (
                item.myRollPoints != null ? (
                  <button
                    type="button"
                    aria-label={`已掷 ${item.myRollPoints} 点`}
                    style={DICE_BUTTON}
                    disabled
                  >
                    <span className="tabular-nums">已掷 {item.myRollPoints}</span>
                  </button>
                ) : rollAskId === item.id ? (
                  <div className="flex gap-1" style={{ position: "relative", zIndex: 2 }}>
                    <button
                      type="button"
                      style={{
                        ...DICE_BUTTON,
                        background: "#2a1c12",
                        color: "#f4efe4",
                        border: "1px solid #2a1c12",
                      }}
                      disabled={pinkBusy === item.id}
                      onClick={() => {
                        setRollAskId(null);
                        void rollPink(item.id);
                      }}
                    >
                      {pinkBusy === item.id ? "…" : "确认"}
                    </button>
                    <button
                      type="button"
                      style={{
                        ...DICE_BUTTON,
                        background: "#fff",
                        color: "#2a1c12",
                      }}
                      disabled={pinkBusy === item.id}
                      onClick={() => setRollAskId(null)}
                    >
                      取消
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    aria-label="掷点"
                    style={DICE_BUTTON}
                    disabled={pinkBusy === item.id}
                    onClick={() => {
                      if (!member) {
                        setError("登录后可以掷点");
                        return;
                      }
                      setRollAskId(item.id);
                    }}
                  >
                    <DiceIcon className="h-4 w-4" />
                    <span>{pinkBusy === item.id ? "掷点中" : "掷点"}</span>
                  </button>
                )
              ) : null;
              return (
                <article
                  key={item.id}
                  data-lot-frame={lotTier}
                  className={`auction-lot auction-lot-${lotTier}${starred ? " is-starred" : ""}`}
                  style={lotMaterial(lotTier, starred)}
                >
                  <div className="auction-lot-body flex flex-col gap-2">
                    <div className="flex gap-2">
                    <div className="flex w-[132px] shrink-0 flex-col gap-1.5">
                    <AuctionItemThumb
                      itemId={item.id}
                      imageData={item.imageData}
                      hasImage={item.hasImage}
                      name={item.name}
                      quality={item.quality}
                      className="h-[132px] w-[132px] shrink-0"
                      style={{ height: 132, width: 132 }}
                      onOpen={(payload) =>
                        setViewer({
                          ...payload,
                          detail: `当前 ¥${item.currentPrice}${
                            item.leadingBidderName
                              ? ` · ${anonymousBidderLabel(isMine)}`
                              : ""
                          }`,
                        })
                      }
                    />
                    {diceButton}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <h3
                            className="flex items-center gap-2 text-lg font-bold"
                            style={LOT_NAME}
                          >
                            <span
                              className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{ background: q.color }}
                            />
                            <span className="min-w-0 truncate">{item.name}</span>
                            <AllianceTag alliance={item.alliance} />
                          </h3>
                          <p className="mt-1 text-xs font-medium" style={LOT_COPY}>
                            {isPinkAuction(item.quality)
                              ? `特殊粉色限价 ¥${item.bidMin ?? item.startPrice}～¥${item.bidMax ?? "-"} · 全员可出价`
                              : `${q.label} · 起拍 ¥${item.startPrice} · 加价 ¥${item.bidIncrement}${
                                  item.priceCap != null
                                    ? ` · 限价 ¥${item.priceCap}，到价后掷点`
                                    : ""
                                }`}
                          </p>
                          <ItemPriceStatsLine
                            stats={item.priceStats}
                            className="mt-1 font-medium"
                            style={LOT_COPY}
                          />
                          <button
                            type="button"
                            className="mt-1 text-left text-xs font-medium"
                            style={{
                              ...LOT_COPY,
                              background: "transparent",
                              border: 0,
                              padding: 0,
                              cursor: "pointer",
                            }}
                            onClick={() =>
                              setOpenDividends((prev) =>
                                prev.includes(item.id)
                                  ? prev.filter((id) => id !== item.id)
                                  : [...prev, item.id],
                              )
                            }
                          >
                            {isPinkAuction(item.quality) ? "参与明细" : "分红明细"}
                            {item.dividendMemberNames.length > 0
                              ? ` · ${item.dividendMemberNames.length}人`
                              : " · 未设置"}
                            {openDividends.includes(item.id) ? " · 收起" : " · 展开"}
                          </button>
                          {openDividends.includes(item.id) && (
                            <p className="mt-1 text-xs font-medium" style={LOT_COPY}>
                              {item.dividendMemberNames.length > 0
                                ? item.dividendMemberNames.join("、")
                                : "未设置"}
                            </p>
                          )}
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          {member && (
                            <button
                              type="button"
                              aria-pressed={starred}
                              aria-label={starred ? "取消收藏" : "收藏"}
                              title={starred ? "取消收藏" : "收藏并置顶"}
                              className="auction-star"
                              style={metalButton(starred)}
                              onClick={() => toggleStar(item.id)}
                            >
                              <StarIcon filled={starred} className="h-5 w-5" />
                              {starred ? "已收藏" : "收藏"}
                            </button>
                          )}
                          <span className="rounded-full bg-emerald-500/15 px-2.5 py-1 text-xs text-emerald-300">
                            {itemStatusLabel(item.status)}
                          </span>
                          {item.remainingSeconds != null && (
                            <span
                              className={`text-xs tabular-nums ${
                                item.remainingSeconds <= LAST_MINUTE_SECONDS
                                  ? "font-semibold text-[var(--accent-crimson)]"
                                  : "text-[var(--text-muted)]"
                              }`}
                            >
                              本件剩余 {formatCountdown(item.remainingSeconds)}
                            </span>
                          )}
                        </div>
                      </div>
                      <p className="mt-2 text-xl font-bold" style={LOT_PRICE}>
                        ¥{item.currentPrice}
                      </p>
                      {!isPinkAuction(item.quality) && (
                        <p className="mt-1 text-sm font-medium" style={LOT_COPY}>
                          {item.leadingBidderName ? (
                            <>
                              当前出价：
                              <span
                                className={
                                  isMine
                                    ? "font-medium text-[var(--accent-gold)]"
                                    : "font-medium text-[var(--text-primary)]"
                                }
                              >
                                {anonymousBidderLabel(isMine)}
                              </span>
                            </>
                          ) : (
                            "暂无出价"
                          )}
                        </p>
                      )}
                      {isPinkAuction(item.quality) &&
                        (item.standingBids?.length ?? 0) > 0 && (
                          <ul className="mt-2 space-y-1 text-sm">
                            {item.standingBids!.map((bid) => (
                              <li key={bid.memberId}>
                                <span
                                  className={
                                    member?.id === bid.memberId
                                      ? "text-[var(--accent-gold)]"
                                      : ""
                                  }
                                >
                                  {anonymousBidderLabel(member?.id === bid.memberId)}
                                </span>
                                {" · "}¥{bid.amount}
                              </li>
                            ))}
                          </ul>
                        )}
                      {waiting && (
                        <p className="mt-3 text-sm font-medium" style={LOT_COPY}>
                          开拍后可出价
                        </p>
                      )}
                      {(item.status === "active" || capRoll) && member && (
                          <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                            <input
                              className="field"
                              type="number"
                              min={
                                isPinkAuction(item.quality)
                                  ? (item.bidMin ?? item.startPrice)
                                  : min
                              }
                              max={
                                isPinkAuction(item.quality)
                                  ? (item.bidMax ?? undefined)
                                  : (item.priceCap ?? undefined)
                              }
                              step={
                                isPinkAuction(item.quality)
                                  ? 1
                                  : item.bidIncrement
                              }
                              value={draftValue(item)}
                              onChange={(e) =>
                                setBidDrafts((prev) => ({
                                  ...prev,
                                  [item.id]: {
                                    value: e.target.value,
                                    touched: true,
                                  },
                                }))
                              }
                            />
                            <button
                              type="button"
                              className="rounded-xl bg-[#e23d4a] px-5 py-3 text-sm font-semibold sm:min-w-[120px] disabled:opacity-50"
                              style={BID_BUTTON}
                              disabled={biddingId === item.id}
                              onClick={() => placeBid(item.id)}
                            >
                              {biddingId === item.id ? "出价中…" : "出价"}
                            </button>
                          </div>
                      )}
                      {(item.status === "active" || capRoll) && !member && (
                        <div className="mt-3 flex items-center gap-3">
                          <p className="text-sm text-[var(--text-muted)]">
                            请以成员身份登录后出价
                          </p>
                        </div>
                      )}
                      {item.status === "voting" && (
                        <div className="mt-3 space-y-2">
                          <p className="text-sm text-[var(--accent-violet)]">
                            匿名投票中
                            {item.voteNeed
                              ? ` · ${item.voteCastCount ?? 0}/${item.voteNeed}`
                              : ""}
                            {item.remainingSeconds != null
                              ? ` · 剩余 ${formatCountdown(item.remainingSeconds)}`
                              : item.voteEndsAt
                                ? ` · 截止 ${formatBeijingDateTime(item.voteEndsAt)}`
                                : ""}
                          </p>
                          {member &&
                          item.dividendMemberIds.includes(member.id) ? (
                            <div className="flex flex-wrap gap-2">
                              {(item.standingBids ?? []).map((bid) => {
                                const mine =
                                  item.myVoteCandidateId === bid.memberId;
                                return (
                                  <button
                                    key={bid.memberId}
                                    type="button"
                                    className={`rounded-xl px-3 py-2 text-sm ${
                                      mine
                                        ? "bg-[#2a3350] text-white"
                                        : "btn-ghost"
                                    }`}
                                    style={{
                                      border: "1px solid #9aa3b5",
                                      borderRadius: 12,
                                      padding: "8px 12px",
                                      background: mine ? "#2a3350" : "#232a3a",
                                      color: "#f3f4f8",
                                      cursor: "pointer",
                                    }}
                                    disabled={pinkBusy === item.id}
                                    onClick={() =>
                                      votePink(item.id, bid.memberId)
                                    }
                                  >
                                    {anonymousBidderLabel(member?.id === bid.memberId)}{" "}
                                    ¥{bid.amount}
                                    {mine ? " · 已选" : ""}
                                  </button>
                                );
                              })}
                            </div>
                          ) : (
                            <p className="text-sm text-[var(--text-muted)]">
                              仅参与者可投票，其他人可看出价
                            </p>
                          )}
                        </div>
                      )}
                      {capRoll && (
                        <div className="mt-2 flex items-center gap-1.5 text-xs" style={LOT_COPY}>
                          <span>
                            最高{" "}
                            {item.highRollPoints != null
                              ? `${item.highRollPoints} 点`
                              : "暂无"}
                            {item.myRollPoints != null
                              ? ` · 我 ${item.myRollPoints}`
                              : ""}
                          </span>
                          <LotHelpTip
                            text={`已到限价 ¥${item.priceCap}，不能再出价。掷 1–100 点，每人一次，跟这件的拍卖时间走。最后一分钟有新掷点再加 60 秒。先掷到 100 点按限价获得。同分时先掷的人优先。`}
                          />
                        </div>
                      )}
                      {item.status === "rolling" &&
                        (item.priceCap == null ||
                          isPinkAuction(item.quality)) && (
                        <div className="mt-3 space-y-2">
                          <p className="text-sm text-[var(--accent-gold)]">
                            同票同价，掷 1–100 点（不可重复，先掷到先占有）
                            {item.remainingSeconds != null
                              ? ` · 剩余 ${formatCountdown(item.remainingSeconds)}`
                              : ""}
                          </p>
                          <ul className="text-sm text-[var(--text-muted)]">
                            {(item.rolls ?? []).map((row) => (
                              <li key={row.memberId}>
                                {anonymousBidderLabel(member?.id === row.memberId)}
                                ：{row.points} 点
                              </li>
                            ))}
                          </ul>
                          {member &&
                          item.tiedMemberIds?.includes(member.id) &&
                          item.myRollPoints == null ? (
                            rollAskId === item.id ? (
                              <div className="space-y-2 rounded-xl border border-[#ffb4ba] bg-[#2a1216] p-3">
                                <p className="text-sm font-semibold">
                                  每人只能掷一次，掷出后不能重来。确认现在掷点？
                                </p>
                                <div className="flex gap-2">
                                  <button
                                    type="button"
                                    className="rounded-xl bg-[#e23d4a] px-5 py-3 text-sm font-semibold disabled:opacity-50"
                                    style={BID_BUTTON}
                                    disabled={pinkBusy === item.id}
                                    onClick={() => {
                                      setRollAskId(null);
                                      void rollPink(item.id);
                                    }}
                                  >
                                    {pinkBusy === item.id ? "掷点中…" : "确认掷点"}
                                  </button>
                                  <button
                                    type="button"
                                    className="rounded-xl px-5 py-3 text-sm font-semibold"
                                    style={{
                                      ...BID_BUTTON,
                                      background: "#232a3a",
                                      border: "1px solid #9aa3b5",
                                    }}
                                    disabled={pinkBusy === item.id}
                                    onClick={() => setRollAskId(null)}
                                  >
                                    取消
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <button
                                type="button"
                                className="rounded-xl bg-[#e23d4a] px-5 py-3 text-sm font-semibold disabled:opacity-50"
                                style={BID_BUTTON}
                                disabled={pinkBusy === item.id}
                                onClick={() => setRollAskId(item.id)}
                              >
                                掷点
                              </button>
                            )
                          ) : item.myRollPoints != null ? (
                            <p className="text-sm">
                              你掷出 {item.myRollPoints} 点
                            </p>
                          ) : null}
                        </div>
                      )}
                    </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {session?.status === "ended" && (
            <div className="space-y-5">
              <div className="rounded-2xl border border-[var(--border-soft)] bg-[rgba(18,22,34,0.95)] p-5 text-center">
                <p className="text-lg font-medium">本场拍卖已结束</p>
                <p className="mt-2 text-sm text-[var(--text-muted)]">
                  下方为本场拍品结果与分红公示，打开本场即可查看成交与自己的分红。
                </p>
              </div>
              {(room?.items?.length ?? 0) > 0 && (
                <AuctionResultsByWinner
                  items={room!.items}
                  highlightMemberId={member?.id ?? null}
                  onOpenItem={(payload) => setViewer(payload)}
                />
              )}
              <DividendReportView
                report={room?.dividendReport ?? null}
                editable={false}
                highlightMemberId={member?.id ?? null}
              />
            </div>
          )}
        </section>

        <p className="relative z-10 mt-6 text-center text-xs text-[var(--text-muted)]">
          不提倡倒爷。本场拍品同时竞拍；粉色比其他物品晚 15 分钟结束。最后一分钟出价只给该件加时 60 秒。
        </p>

        {toast && (
          <div className="pointer-events-none fixed bottom-8 left-1/2 z-50 -translate-x-1/2 rounded-full border border-[var(--border-soft)] bg-[#1a2030] px-4 py-2 text-sm shadow-lg">
            {toast}
          </div>
        )}

        <div className="pointer-events-none fixed inset-0 z-[60] overflow-hidden">
          {danmaku.map((d) => (
            <div
              key={d.id}
              className={`auction-danmaku absolute whitespace-nowrap rounded-full border px-4 py-2 font-bold shadow-lg ${
                d.variant === "peak"
                  ? "border-[#ffb4b4] bg-[#3a1218] text-[#ffe1e1]"
                  : d.variant === "high"
                    ? "border-[#d6b4ff] bg-[#241838] text-[#f3e8ff]"
                    : "border-[#e3c56a] bg-[#241c10] text-[#ffe7a8]"
              }`}
              style={{
                top: `${d.top}%`,
                transform: "translateX(105vw)",
                animationDelay: `${d.delay}s`,
              }}
            >
              {d.text}
            </div>
          ))}
        </div>

        {viewer && (
          <AuctionItemLightbox
            open
            imageData={viewer.imageData}
            itemId={viewer.itemId}
            hasImage={viewer.hasImage}
            name={viewer.name}
            quality={viewer.quality}
            detail={viewer.detail}
            onClose={() => setViewer(null)}
          />
        )}
      </div>
    </div>
  );
}
