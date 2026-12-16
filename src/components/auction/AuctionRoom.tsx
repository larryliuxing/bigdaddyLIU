"use client";

import { useEffect, useMemo, useRef, useState } from "react";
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
import { DividendReportView } from "./DividendReportView";
import { AllianceTag } from "./AllianceTag";
import { AuctionResultsByWinner } from "./AuctionResultsByWinner";
import {
  AuctionItemLightbox,
  AuctionItemThumb,
  type AuctionItemViewerPayload,
} from "./AuctionItemImage";
import { ItemPriceStatsLine } from "./ItemPriceStatsLine";
import { ITEM_LAST_MINUTE_MS } from "@/lib/auction/itemClock";
import { anonymousBidderLabel } from "@/lib/auction/bidderPrivacy";
import { isPinkAuction } from "@/lib/auction/pink";
import {
  buildNowPlayingDanmaku,
  parseFanfareKind,
  playBidFanfare,
  unlockBidFanfare,
} from "@/lib/auction/bidFanfare";
import { mergeAuctionRoom } from "@/lib/auction/mergeRoom";
import {
  filterAuctionHallItems,
  readAuctionStars,
  writeAuctionStars,
  type AuctionHallFilter,
} from "@/lib/auction/hallFilter";
import { getSoundVolume } from "@/lib/sound/volume";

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
  const [soundOn, setSoundOn] = useState(true);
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
  const [viewer, setViewer] = useState<AuctionItemViewerPayload | null>(null);
  const [hallFilter, setHallFilter] = useState<AuctionHallFilter>("all");
  const [starredIds, setStarredIds] = useState<number[]>([]);
  const [danmaku, setDanmaku] = useState<
    Array<{ id: string; text: string; top: number; variant: "bid" | "track" }>
  >([]);
  const staticItemsKeyRef = useRef(
    (initialRoom?.items ?? []).map((item) => item.id).join(","),
  );
  const staticSessionStatusRef = useRef<string | null>(
    initialRoom?.session?.status ?? null,
  );
  const audioCtxRef = useRef<AudioContext | null>(null);
  const lastEventIdRef = useRef(0);
  const eventsBootstrapped = useRef(false);
  const remainingActive = remaining != null;
  const LAST_MINUTE_SECONDS = ITEM_LAST_MINUTE_MS / 1000;
  const DANMAKU_MS = 12000;

  function pushDanmaku(
    text: string,
    key: string,
    variant: "bid" | "track",
    top: number,
  ) {
    setDanmaku((prev) => [
      ...prev.filter((d) => d.id !== key).slice(-10),
      { id: key, text, top, variant },
    ]);
    window.setTimeout(() => {
      setDanmaku((prev) => prev.filter((d) => d.id !== key));
    }, DANMAKU_MS);
  }

  useEffect(() => {
    const unlock = () => {
      void unlockBidFanfare();
    };
    window.addEventListener("pointerdown", unlock, { once: true });
    return () => window.removeEventListener("pointerdown", unlock);
  }, []);

  // Play fanfare + dual danmaku for everyone when a high bid lands
  useEffect(() => {
    const events = room?.recentEvents ?? [];
    if (!events.length) return;
    const newestFirst = events;
    const maxId = Math.max(...newestFirst.map((e) => e.id));
    if (!eventsBootstrapped.current) {
      eventsBootstrapped.current = true;
      lastEventIdRef.current = maxId;
      return;
    }
    const fresh = newestFirst
      .filter((e) => e.id > lastEventIdRef.current)
      .sort((a, b) => a.id - b.id);
    lastEventIdRef.current = maxId;
    for (const ev of fresh) {
      const tier = parseFanfareKind(ev.kind);
      if (!tier) continue;
      const lane = 12 + Math.floor(Math.random() * 28);
      pushDanmaku(ev.message, `bid-${ev.id}`, "bid", lane);
      pushDanmaku(
        buildNowPlayingDanmaku(tier),
        `track-${ev.id}`,
        "track",
        Math.min(70, lane + 18),
      );
      if (soundOn) void playBidFanfare(tier);
    }
  }, [room?.recentEvents, soundOn]);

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
      setRoom(data.room);
      setRemaining(data.room.remainingSeconds);
      return data.room as AuctionRoomState;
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
      setRoom((prev) => mergeAuctionRoom(prev, data.room));
      setRemaining(data.room.remainingSeconds);
    };

    const schedule = () => {
      timer = window.setTimeout(() => {
        void tick().finally(() => {
          if (alive) schedule();
        });
      }, liveRef.current ? 800 : 2500);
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
      setRemaining((prev) => (prev == null ? prev : Math.max(0, prev - 1)));
      setRoom((prev) => {
        if (!prev) return prev;
        const tickItem = (item: AuctionItem) =>
          item.remainingSeconds == null
            ? item
            : {
                ...item,
                remainingSeconds: Math.max(0, item.remainingSeconds - 1),
              };
        return {
          ...prev,
          items: prev.items.map(tickItem),
          activeItems: prev.activeItems.map(tickItem),
          activeItem: prev.activeItem ? tickItem(prev.activeItem) : null,
        };
      });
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

  function playBidSound() {
    if (!soundOn) return;
    try {
      const ctx =
        audioCtxRef.current ??
        new AudioContext();
      audioCtxRef.current = ctx;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.frequency.value = 880;
      gain.gain.value = 0.04 * getSoundVolume();
      osc.start();
      osc.stop(ctx.currentTime + 0.08);
    } catch {
      /* ignore */
    }
  }

  async function placeBid(itemId: number) {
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
        // Refresh authoritative state after rejected optimistic update
        const refresh = await fetch(
          "/api/auction/session?sessions=0&lite=1",
        );
        const refreshData = await refresh.json();
        if (refresh.ok) {
          setRoom((prev) => mergeAuctionRoom(prev, refreshData.room));
          setRemaining(refreshData.room.remainingSeconds);
        }
        return;
      }
      setRoom((prev) => mergeAuctionRoom(prev, data.room));
      setRemaining(data.room.remainingSeconds);
      setToast(
        data.bid?.amount != null ? `你出价 ¥${data.bid.amount}` : "出价成功",
      );
      // Tiny beep only for normal bids; high tiers use fanfare via event sync
      if (!(data.bid?.amount > 300)) playBidSound();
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
      setRoom((prev) => mergeAuctionRoom(prev, data.room));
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
      setRoom((prev) => mergeAuctionRoom(prev, data.room));
      setToast(`掷出 ${data.points} 点`);
      window.setTimeout(() => setToast(""), 1800);
    } finally {
      setPinkBusy(null);
    }
  }

  return (
    <div className="app-shell">
      <div className="auction-frame">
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

        <section className="relative z-10 mb-4 rounded-2xl border border-[var(--border-soft)] bg-[rgba(18,22,34,0.92)] p-4">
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
              <label className="flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
                <input
                  type="checkbox"
                  checked={soundOn}
                  onChange={(e) => {
                    setSoundOn(e.target.checked);
                    if (e.target.checked) void unlockBidFanfare();
                  }}
                />
                出价音效
              </label>
            </div>
          </div>
          <ul className="max-h-56 space-y-1.5 overflow-y-auto overscroll-contain pr-1 text-sm text-[var(--text-muted)] sm:max-h-72">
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
                  ...(member ? ([["star", "收藏"]] as const) : []),
                ] as const
              ).map(([id, label]) => {
                const on = hallFilter === id;
                const tone =
                  id === "purple"
                    ? "border-[#c084fc] text-[#c084fc]"
                    : id === "pink"
                      ? "border-[#f9a8d4] text-[#f9a8d4]"
                      : id === "gold" || id === "star"
                        ? "border-[var(--accent-gold)] text-[var(--accent-gold)]"
                        : "border-white/80 text-white";
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={on}
                    className={`rounded-full border px-3 py-1 text-sm ${
                      on
                        ? `${tone} bg-white/10`
                        : "border-[var(--border-soft)] text-[var(--text-muted)]"
                    }`}
                    onClick={() => setHallFilter(id)}
                  >
                    {id === "star" ? (
                      <span className="inline-flex items-center gap-1">
                        <StarIcon filled className="h-3.5 w-3.5" />
                        {label}
                      </span>
                    ) : (
                      label
                    )}
                  </button>
                );
              })}
              {member && (
                <span className="text-xs text-[var(--text-muted)]">
                  点每件右上角的星收藏，本场排到最上面
                </span>
              )}
            </div>
          )}
          {waiting && (
            <div className="rounded-2xl border border-[var(--border-soft)] bg-[rgba(18,22,34,0.95)] px-4 py-4">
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
            <div className="rounded-2xl border border-[var(--border-soft)] bg-[rgba(18,22,34,0.95)] py-10 text-center text-[var(--text-muted)]">
              本场暂无竞拍中的拍品
            </div>
          )}

          {boardItems.length > 0 && visibleItems.length === 0 && (
            <div className="rounded-2xl border border-[var(--border-soft)] bg-[rgba(18,22,34,0.95)] py-8 text-center text-sm text-[var(--text-muted)]">
              {hallFilter === "star"
                ? "还没有收藏。点拍品旁边的星，会排到最上面"
                : hallFilter === "purple"
                  ? "没有紫色拍品"
                  : hallFilter === "pink"
                    ? "没有粉色拍品"
                    : "没有金色拍品"}
            </div>
          )}

          {visibleItems.map((item) => {
              const q = qualityMeta(item.quality);
              const min = room?.minNextBids?.[item.id] ?? item.startPrice;
              const isMine =
                member != null && item.leadingBidderId === member.id;
              const starred = starredSet.has(item.id);
              const capRoll =
                item.status === "rolling" &&
                item.priceCap != null &&
                !isPinkAuction(item.quality);
              const diceButton = capRoll ? (
                <button
                  type="button"
                  aria-label={
                    item.myRollPoints != null
                      ? `已掷 ${item.myRollPoints} 点`
                      : "掷点"
                  }
                  title={
                    item.myRollPoints != null
                      ? `你掷出 ${item.myRollPoints} 点`
                      : "掷 1–100 点"
                  }
                  className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-[#c4895a] bg-[#f4efe4] text-[#2a1c12] disabled:opacity-60"
                  disabled={
                    pinkBusy === item.id || item.myRollPoints != null
                  }
                  onClick={() => {
                    if (!member) {
                      setError("登录后可以掷点");
                      return;
                    }
                    rollPink(item.id);
                  }}
                >
                  {item.myRollPoints != null ? (
                    <span className="text-base font-bold tabular-nums">
                      {item.myRollPoints}
                    </span>
                  ) : (
                    <DiceIcon />
                  )}
                </button>
              ) : null;
              return (
                <article
                  key={item.id}
                  className={`rounded-2xl border bg-[rgba(18,22,34,0.95)] p-4 ${
                    starred
                      ? "border-[var(--accent-gold)]"
                      : "border-[var(--border-soft)]"
                  }`}
                >
                  <div className="flex flex-col gap-4 sm:flex-row">
                    <AuctionItemThumb
                      itemId={item.id}
                      imageData={item.imageData}
                      hasImage={item.hasImage}
                      name={item.name}
                      quality={item.quality}
                      className="mx-auto h-28 w-28 sm:mx-0"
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
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <h3 className="flex items-center gap-2 text-lg font-bold">
                            <span
                              className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{ background: q.color }}
                            />
                            <span className="min-w-0 truncate">{item.name}</span>
                            <AllianceTag alliance={item.alliance} />
                          </h3>
                          <p className="mt-1 text-xs text-[var(--text-muted)]">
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
                            className="mt-1"
                          />
                          <p className="mt-1 text-xs text-[var(--text-muted)]">
                            {isPinkAuction(item.quality) ? "参与者：" : "分红人员："}
                            {item.dividendMemberNames.length > 0
                              ? item.dividendMemberNames.join("、")
                              : "未设置"}
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          {member && (
                            <button
                              type="button"
                              aria-pressed={starred}
                              aria-label={starred ? "取消收藏" : "收藏"}
                              title={starred ? "取消收藏" : "收藏并置顶"}
                              className={`flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold ${
                                starred
                                  ? "border-[var(--accent-gold)] bg-[rgba(232,168,74,0.18)] text-[var(--accent-gold)]"
                                  : "border-[var(--accent-gold)] text-[var(--accent-gold)]"
                              }`}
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
                      <p className="mt-3 text-2xl font-bold text-[var(--accent-gold)]">
                        ¥{item.currentPrice}
                      </p>
                      {!isPinkAuction(item.quality) && (
                        <p className="mt-1 text-sm text-[var(--text-muted)]">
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
                        <p className="mt-3 text-sm text-[var(--text-muted)]">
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
                              disabled={biddingId === item.id}
                              onClick={() => placeBid(item.id)}
                            >
                              {biddingId === item.id ? "出价中…" : "出价"}
                            </button>
                            {diceButton}
                          </div>
                      )}
                      {(item.status === "active" || capRoll) && !member && (
                        <div className="mt-3 flex items-center gap-3">
                          <p className="text-sm text-[var(--text-muted)]">
                            请以成员身份登录后出价
                          </p>
                          {diceButton}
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
                        <div className="mt-2 space-y-1">
                          <p className="text-sm text-[var(--accent-gold)]">
                            已到限价 ¥{item.priceCap}，再出价会失败。点骰子掷 1–100 点，每人一次。
                            {item.remainingSeconds != null
                              ? ` · 剩余 ${formatCountdown(item.remainingSeconds)}`
                              : ""}
                          </p>
                          <p className="text-sm">
                            当前最高{" "}
                            {item.highRollPoints != null
                              ? `${item.highRollPoints} 点`
                              : "还没有"}
                            {item.myRollPoints != null
                              ? ` · 我的点数 ${item.myRollPoints}`
                              : ""}
                            {item.myRollPoints != null &&
                            item.highRollPoints === item.myRollPoints
                              ? "。你的点数就是当前最高，同分先掷的人优先。"
                              : ""}
                          </p>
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
                            <button
                              type="button"
                              className="rounded-xl bg-[#e23d4a] px-5 py-3 text-sm font-semibold disabled:opacity-50"
                              disabled={pinkBusy === item.id}
                              onClick={() => rollPink(item.id)}
                            >
                              {pinkBusy === item.id ? "掷点中…" : "掷点"}
                            </button>
                          ) : item.myRollPoints != null ? (
                            <p className="text-sm">
                              你掷出 {item.myRollPoints} 点
                            </p>
                          ) : null}
                        </div>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}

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
          不提倡倒爷。本场拍品同时竞拍；最后一分钟出价只给该件加时 60 秒。
        </p>

        {toast && (
          <div className="pointer-events-none fixed bottom-8 left-1/2 z-50 -translate-x-1/2 rounded-full border border-[var(--border-soft)] bg-[#1a2030] px-4 py-2 text-sm shadow-lg">
            {toast}
          </div>
        )}

        <div className="pointer-events-none fixed inset-x-0 top-14 z-[60] h-56 overflow-hidden">
          {danmaku.map((d) => (
            <div
              key={d.id}
              className={`auction-danmaku absolute whitespace-nowrap rounded-full border px-4 py-2 font-bold shadow-lg ${
                d.variant === "track"
                  ? "border-[rgba(123,108,255,0.45)] bg-[rgba(30,24,55,0.88)] text-[var(--accent-violet)]"
                  : "border-[rgba(232,168,74,0.45)] bg-[rgba(28,22,12,0.88)] text-[var(--accent-gold)]"
              }`}
              style={{ top: `${d.top}%` }}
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
