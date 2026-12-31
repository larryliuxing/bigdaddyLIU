"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type {
  AuctionItem,
  AuctionRoomState,
  AuctionSessionSummary,
  DividendReport,
  Member,
} from "@/lib/types";
import {
  beijingDateFromIso,
  beijingHmFromIso,
  beijingTodayDate,
  formatBeijingSessionLabel,
  formatCountdown,
  fromBeijingDateAndTime,
  isSessionEditable,
  QUALITY_OPTIONS,
  qualityMeta,
  sessionLifecycleLabel,
  auctionItemStatusLabel,
} from "@/lib/auction/client";
import {
  AddAuctionItemForm,
  resolveCopyMemberIds,
} from "./AddAuctionItemForm";
import { AUCTION_ALLIANCES, type AuctionAlliance } from "@/lib/auction/alliance";
import { MAX_AUCTION_DURATION_MINUTES } from "@/lib/auction/duration";
import {
  MAX_AUCTION_TAX_PERCENT,
  auctionTaxRangeLabel,
} from "@/lib/auction/tax";
import { isPinkAuction } from "@/lib/auction/pink";
import { AllianceTag } from "./AllianceTag";
import { DividendReportView } from "./DividendReportView";
import {
  AuctionItemLightbox,
  AuctionItemThumb,
  type AuctionItemViewerPayload,
} from "./AuctionItemImage";
import { ItemPriceStatsLine } from "./ItemPriceStatsLine";
import { AuctionResultsByWinner } from "./AuctionResultsByWinner";
import { mergeAuctionRoom } from "@/lib/auction/mergeRoom";
import {
  CopyPreviousParticipantsButton,
  ParticipantOcrPanel,
} from "./ParticipantOcrPanel";
import { LockIcon } from "@/components/Icons";

function statusTone(status: AuctionSessionSummary["status"]) {
  if (status === "live") return "bg-emerald-500/15 text-emerald-300";
  if (status === "ended") return "bg-slate-500/20 text-slate-300";
  return "bg-amber-500/15 text-amber-200";
}

function LotPriceChip({
  children,
  clickable,
  onClick,
}: {
  children: ReactNode;
  clickable: boolean;
  onClick?: () => void;
}) {
  const className =
    "inline-flex items-center rounded-lg border border-[var(--border-soft)] bg-[#1c2230] px-2.5 py-1 text-xs font-medium";
  if (!clickable) {
    return <span className={className}>{children}</span>;
  }
  return (
    <button
      type="button"
      className={`${className} transition hover:border-[rgba(123,108,255,0.45)] hover:bg-[#252d40]`}
      onClick={onClick}
      title="点击修改拍品"
    >
      {children}
    </button>
  );
}

export function AuctionManagePanel({
  initialMembers,
  adminName,
}: {
  initialMembers: Member[];
  adminName: string;
}) {
  const router = useRouter();
  const [sessions, setSessions] = useState<AuctionSessionSummary[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [room, setRoom] = useState<AuctionRoomState | null>(null);
  const [createDate, setCreateDate] = useState(beijingTodayDate);
  const [createTime, setCreateTime] = useState("15:00");
  const [createDuration, setCreateDuration] = useState(30);
  const [createTaxPercent, setCreateTaxPercent] = useState(5);
  const [editDate, setEditDate] = useState(beijingTodayDate);
  const [editTime, setEditTime] = useState("15:00");
  const [editDuration, setEditDuration] = useState(30);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [dividendReport, setDividendReport] = useState<DividendReport | null>(
    null,
  );
  const [taxPercent, setTaxPercent] = useState(5);
  const [viewer, setViewer] = useState<AuctionItemViewerPayload | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState("");
  const [editQuality, setEditQuality] = useState<AuctionItem["quality"]>("purple");
  const [editAlliance, setEditAlliance] = useState<AuctionAlliance>("one");
  const [editStartPrice, setEditStartPrice] = useState(5);
  const [editBidIncrement, setEditBidIncrement] = useState(5);
  const [editBidMin, setEditBidMin] = useState(10);
  const [editBidMax, setEditBidMax] = useState(100);
  const [editPriceCap, setEditPriceCap] = useState("");
  const [editMemberIds, setEditMemberIds] = useState<number[]>([]);
  const [editMemberQuery, setEditMemberQuery] = useState("");
  const [editMemberTab, setEditMemberTab] = useState<"members" | "ocr">(
    "members",
  );
  const [editOcrNonce, setEditOcrNonce] = useState(0);
  const [reDate, setReDate] = useState(beijingTodayDate);
  const [reTime, setReTime] = useState("15:00");
  const [reDuration, setReDuration] = useState(30);
  const [reauctionIds, setReauctionIds] = useState<number[]>([]);
  const [handingId, setHandingId] = useState<number | null>(null);
  const [payingKey, setPayingKey] = useState<string | null>(null);

  const syncEditFields = useCallback((nextRoom: AuctionRoomState | null) => {
    const session = nextRoom?.session;
    if (!session) return;
    const start = session.scheduledStart || session.startedAt;
    if (start) {
      setEditDate(beijingDateFromIso(start));
      setEditTime(beijingHmFromIso(start));
    }
    setEditDuration(session.durationMinutes || 30);
    setTaxPercent(Number((session.taxRate * 100).toFixed(1)));
  }, []);

  const primeReauction = useCallback((nextRoom: AuctionRoomState | null) => {
    const nextSession = nextRoom?.session;
    if (!nextSession || nextSession.status !== "ended") {
      setReauctionIds([]);
      return;
    }
    setReauctionIds((nextRoom?.items ?? []).map((item) => item.id));
    const start = nextSession.scheduledStart || nextSession.startedAt;
    setReTime(start ? beijingHmFromIso(start) : "15:00");
    setReDate(beijingTodayDate());
    setReDuration(nextSession.durationMinutes || 30);
  }, []);

  const loadList = useCallback(async () => {
    const res = await fetch("/api/auction/session?room=0");
    const data = await res.json();
    if (!res.ok) return;
    setSessions(data.sessions || []);
  }, []);

  const loadDetail = useCallback(
    async (sessionId: number) => {
      const res = await fetch(
        `/api/auction/session?sessionId=${sessionId}&bootstrap=1`,
      );
      const data = await res.json();
      if (!res.ok) return;
      setSessions(data.sessions || []);
      setRoom(data.room);
      syncEditFields(data.room);
      primeReauction(data.room);
      const report =
        (data.room?.dividendReport as DividendReport | null) ?? null;
      setDividendReport(report);
    },
    [primeReauction, syncEditFields],
  );

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      void loadList();
    }, 0);
    return () => window.clearTimeout(timeout);
  }, [loadList]);

  useEffect(() => {
    if (selectedId == null) return;
    let alive = true;
    const tick = async () => {
      const res = await fetch(
        `/api/auction/session?sessionId=${selectedId}&lite=1&sessions=0`,
      );
      const data = await res.json();
      if (!alive || !res.ok) return;
      setRoom((prev) => mergeAuctionRoom(prev, data.room));
      if (data.room?.dividendReport) {
        setDividendReport(data.room.dividendReport as DividendReport);
      }
    };
    const timer = window.setInterval(() => {
      void tick();
    }, 4000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [selectedId]);

  async function createSession() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const scheduledStart = fromBeijingDateAndTime(createDate, createTime);
      const res = await fetch("/api/auction/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create",
          scheduledStart,
          durationMinutes: createDuration,
          taxPercent: createTaxPercent,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "创建失败");
        return;
      }
      setSessions(data.sessions || []);
      setMessage(
        `已新建场次：${formatBeijingSessionLabel(scheduledStart)} · 税率（管理费） ${createTaxPercent}%`,
      );
      setCreateDate(beijingTodayDate());
      setCreateTime("15:00");
      setCreateDuration(30);
      setCreateTaxPercent(5);
    } catch {
      setError("网络错误");
    } finally {
      setBusy(false);
    }
  }

  async function saveSchedule() {
    if (selectedId == null) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const scheduledStart = fromBeijingDateAndTime(editDate, editTime);
      const res = await fetch("/api/auction/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "updateSchedule",
          sessionId: selectedId,
          scheduledStart,
          durationMinutes: editDuration,
          taxPercent,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "保存失败");
        return;
      }
      setSessions(data.sessions || []);
      setRoom(data.room);
      syncEditFields(data.room);
      setMessage(`场次设置已更新 · 税率（管理费） ${taxPercent}%`);
    } catch {
      setError("网络错误");
    } finally {
      setBusy(false);
    }
  }

  async function deleteSession(sessionId: number, label: string) {
    const ok = window.confirm(
      `确认删除场次「${label}」？\n\n删除不可恢复，该场次下全部拍品也将一并删除。`,
    );
    if (!ok) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch("/api/auction/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete", sessionId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "删除失败");
        return;
      }
      setSessions(data.sessions || []);
      if (selectedId === sessionId) {
        setSelectedId(null);
        setRoom(null);
      }
      setMessage("场次已删除");
    } catch {
      setError("网络错误");
    } finally {
      setBusy(false);
    }
  }

  async function sessionAction(action: string) {
    if (selectedId == null) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch("/api/auction/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, sessionId: selectedId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "操作失败");
        return;
      }
      setSessions(data.sessions || []);
      setRoom(data.room);
      const labels: Record<string, string> = {
        start: "拍卖已开始，全部拍品同时竞拍",
        end: "拍卖已结束",
      };
      setMessage(labels[action] || "完成");
    } catch {
      setError("网络错误");
    } finally {
      setBusy(false);
    }
  }

  function toggleReauction(id: number) {
    setReauctionIds((prev) =>
      prev.includes(id) ? prev.filter((itemId) => itemId !== id) : [...prev, id],
    );
  }

  async function reauction(mode: "all" | "selected") {
    if (selectedId == null || !room?.session) return;
    const sourceItems = room.items ?? [];
    const ids =
      mode === "all"
        ? sourceItems.map((item) => item.id)
        : reauctionIds.filter((id) => sourceItems.some((item) => item.id === id));
    if (ids.length === 0) {
      setError(mode === "all" ? "本场没有拍品" : "请选择要重拍的拍品");
      setMessage("");
      return;
    }
    const scheduledStart = fromBeijingDateAndTime(reDate, reTime);
    const when = formatBeijingSessionLabel(scheduledStart);
    const scope =
      ids.length === sourceItems.length
        ? `全部 ${ids.length} 件`
        : `所选 ${ids.length} 件`;
    const ok = window.confirm(
      `确认重拍${scope}？\n\n新场次开始时间：${when}\n时长 ${reDuration} 分钟\n\n原场次的成交和分红会保留。`,
    );
    if (!ok) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch("/api/auction/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "reauction",
          sessionId: selectedId,
          itemIds: ids,
          scheduledStart,
          durationMinutes: reDuration,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "重拍失败");
        return;
      }
      const nextId = Number(data.session?.id);
      setMessage(`已新建场次，重拍 ${data.itemCount ?? ids.length} 件`);
      if (nextId) {
        setSelectedId(nextId);
        await loadDetail(nextId);
      }
    } catch {
      setError("网络错误");
    } finally {
      setBusy(false);
    }
  }

  async function removeItem(id: number) {
    if (!window.confirm("确认删除该拍品？删除不可恢复。")) return;
    if (selectedId == null) return;
    const res = await fetch(
      `/api/auction/items?id=${id}&sessionId=${selectedId}`,
      { method: "DELETE" },
    );
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "删除失败");
      return;
    }
    setRoom(data.room);
    setEditingId((cur) => (cur === id ? null : cur));
    await loadList();
  }

  function beginEditItem(item: AuctionItem) {
    setEditingId(item.id);
    setEditName(item.name);
    setEditQuality(item.quality);
    setEditAlliance(item.alliance ?? "one");
    setEditStartPrice(item.startPrice);
    setEditBidIncrement(item.bidIncrement);
    setEditBidMin(item.bidMin ?? item.startPrice);
    setEditBidMax(item.bidMax ?? 100);
    setEditPriceCap(item.priceCap != null ? String(item.priceCap) : "");
    setEditMemberIds(item.dividendMemberIds ?? []);
    setEditMemberQuery("");
    setEditMemberTab("members");
    setEditOcrNonce((n) => n + 1);
    setError("");
    setMessage("");
  }

  function toggleEditMember(id: number) {
    setEditMemberIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  async function saveEditItem(id: number) {
    if (selectedId == null) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/auction/items", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id,
          name: editName,
          quality: editQuality,
          startPrice: isPinkAuction(editQuality) ? editBidMin : editStartPrice,
          bidIncrement: isPinkAuction(editQuality) ? 1 : editBidIncrement,
          bidMin: isPinkAuction(editQuality) ? editBidMin : null,
          bidMax: isPinkAuction(editQuality) ? editBidMax : null,
          priceCap:
            isPinkAuction(editQuality) || editPriceCap.trim() === ""
              ? null
              : Number(editPriceCap),
          dividendMemberIds: editMemberIds,
          alliance: editAlliance,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "修改失败");
        return;
      }
      setRoom(data.room);
      setEditingId(null);
      setMessage("拍品已更新");
    } catch {
      setError("网络错误");
    } finally {
      setBusy(false);
    }
  }

  function applyDividendPayload(data: {
    report?: DividendReport | null;
    room?: AuctionRoomState | null;
  }) {
    if (data.report) {
      setDividendReport(data.report);
      setTaxPercent(Number((data.report.taxRate * 100).toFixed(1)));
    }
    if (data.room) setRoom(data.room);
  }

  async function calculateDividends() {
    if (selectedId == null) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch("/api/auction/dividends", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "calculate",
          sessionId: selectedId,
          taxPercent,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "计算失败");
        return;
      }
      applyDividendPayload(data);
      const fundTax = Number(data.fundTax);
      if (data.balanceTracked === false) {
        setMessage("这场是以前的拍卖，不计入余额，战盟基金也不变");
      } else {
        setMessage(
          Number.isFinite(fundTax) && fundTax >= 1
            ? `分红已记入每人余额，税额 ${fundTax.toLocaleString("zh-CN")} 已转入战盟基金`
            : "分红已记入每人余额",
        );
      }
    } catch {
      setError("网络错误");
    } finally {
      setBusy(false);
    }
  }

  async function updateDividendPower(action: "lockPower" | "unlockPower" | "refreshPower") {
    if (selectedId == null) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch("/api/auction/dividends", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, sessionId: selectedId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "分红战力状态没有改成");
        return;
      }
      applyDividendPayload(data);
      setMessage(
        action === "lockPower"
          ? "已锁定本场分红战力"
          : action === "unlockPower"
            ? "已解锁，可以刷新战力后重算分红"
            : "已按最新战力重新计算分红",
      );
    } catch {
      setError("网络错误");
    } finally {
      setBusy(false);
    }
  }

  async function setItemDividendMembers(itemId: number, memberIds: number[]) {
    if (selectedId == null) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/auction/dividends", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "setItemMembers",
          sessionId: selectedId,
          itemId,
          memberIds,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "调整名单失败");
        return;
      }
      applyDividendPayload(data);
      setMessage("已更新该拍品分红名单");
    } catch {
      setError("网络错误");
    } finally {
      setBusy(false);
    }
  }

  async function toggleWinnerPaid(winnerKey: string) {
    if (selectedId == null || payingKey != null) return;
    const current = room?.paidWinnerKeys ?? [];
    const nextPaid = !current.includes(winnerKey);
    setError("");
    setPayingKey(winnerKey);
    setRoom((prev) => {
      if (!prev) return prev;
      const keys = new Set(prev.paidWinnerKeys ?? []);
      if (nextPaid) keys.add(winnerKey);
      else keys.delete(winnerKey);
      return { ...prev, paidWinnerKeys: [...keys] };
    });
    try {
      const res = await fetch("/api/auction/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "winnerPaid",
          sessionId: selectedId,
          winnerKey,
          paid: nextPaid,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "付款状态没有改成");
        setRoom((prev) =>
          prev ? { ...prev, paidWinnerKeys: current } : prev,
        );
        return;
      }
      const saved = Array.isArray(data.paidWinnerKeys)
        ? (data.paidWinnerKeys as string[])
        : null;
      if (saved) {
        setRoom((prev) => (prev ? { ...prev, paidWinnerKeys: saved } : prev));
      }
    } catch {
      setError("网络错误");
      setRoom((prev) => (prev ? { ...prev, paidWinnerKeys: current } : prev));
    } finally {
      setPayingKey(null);
    }
  }

  async function toggleHanded(item: AuctionItem) {
    if (item.status !== "sold" || handingId != null) return;
    const next = !item.handedOut;
    setError("");
    setHandingId(item.id);
    setRoom((prev) => {
      if (!prev) return prev;
      const patch = (row: AuctionItem) =>
        row.id === item.id ? { ...row, handedOut: next } : row;
      return {
        ...prev,
        items: prev.items.map(patch),
        activeItems: prev.activeItems.map(patch),
        activeItem: prev.activeItem ? patch(prev.activeItem) : null,
      };
    });
    try {
      const res = await fetch("/api/auction/items", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: item.id,
          action: "handedOut",
          handedOut: next,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "发放状态没有改成");
        setRoom((prev) => {
          if (!prev) return prev;
          const patch = (row: AuctionItem) =>
            row.id === item.id ? { ...row, handedOut: item.handedOut } : row;
          return {
            ...prev,
            items: prev.items.map(patch),
            activeItems: prev.activeItems.map(patch),
            activeItem: prev.activeItem ? patch(prev.activeItem) : null,
          };
        });
        return;
      }
      const saved = data.item as AuctionItem | undefined;
      if (saved) {
        setRoom((prev) => {
          if (!prev) return prev;
          const patch = (row: AuctionItem) =>
            row.id === saved.id ? { ...row, handedOut: saved.handedOut } : row;
          return {
            ...prev,
            items: prev.items.map(patch),
            activeItems: prev.activeItems.map(patch),
            activeItem: prev.activeItem ? patch(prev.activeItem) : null,
          };
        });
      }
    } catch {
      setError("网络错误");
    } finally {
      setHandingId(null);
    }
  }

  async function openSession(sessionId: number) {
    setError("");
    setMessage("");
    setSelectedId(sessionId);
    await loadDetail(sessionId);
  }

  async function openReauction(sessionId: number) {
    await openSession(sessionId);
    window.setTimeout(() => {
      document.getElementById("reauction-panel")?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    }, 50);
  }

  const session = room?.session;
  const items: AuctionItem[] = room?.items ?? [];
  const latestItem = items.reduce<(typeof items)[number] | null>(
    (best, item) => (!best || item.id > best.id ? item : best),
    null,
  );
  const previousMemberIds = latestItem?.dividendMemberIds ?? [];
  const editable = session ? isSessionEditable(session.status) : false;
  const editRoster = initialMembers.filter((m) => m.status !== "exited");
  const editMemberQ = editMemberQuery.trim();
  const editVisibleRoster = editMemberQ
    ? editRoster.filter((m) => m.name.includes(editMemberQ))
    : editRoster;
  const editSelectedMembers = editRoster.filter((m) =>
    editMemberIds.includes(m.id),
  );

  return (
    <div className="app-shell">
      <div className="auction-frame">
        <header className="mb-6 flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-sm text-[var(--text-muted)]">拍卖管理</p>
            <h1 className="mt-1 text-2xl font-bold">
              {selectedId == null ? "场次管理" : "场次详情"}
            </h1>
            <p className="mt-1 text-sm text-[var(--text-muted)]">
              管理员：{adminName} · 时间均为北京时间
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {selectedId != null && (
              <button
                type="button"
                className="btn-ghost text-sm"
                onClick={() => {
                  setSelectedId(null);
                  setRoom(null);
                  setError("");
                  setMessage("");
                  void loadList();
                }}
              >
                返回场次列表
              </button>
            )}
            <button
              type="button"
              className="btn-ghost text-sm"
              onClick={() => router.push("/admin")}
            >
              返回后台
            </button>
            <button
              type="button"
              className="btn-ghost text-sm"
              onClick={() => router.push("/auction")}
            >
              查看拍卖大厅
            </button>
          </div>
        </header>

        {message && <p className="mb-3 text-sm text-emerald-400">{message}</p>}
        {error && (
          <p className="mb-3 text-sm text-[var(--accent-crimson)]">{error}</p>
        )}

        {selectedId == null ? (
          <>
            <section className="mb-5 rounded-2xl border border-[var(--border-soft)] bg-[rgba(18,22,34,0.95)] p-4">
              <h2 className="text-sm font-medium text-[var(--text-muted)]">
                新建场次
              </h2>
              <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end">
                <label className="block flex-1 space-y-1.5">
                  <span className="text-xs text-[var(--text-muted)]">日期</span>
                  <input
                    className="field"
                    type="date"
                    value={createDate}
                    onChange={(e) => setCreateDate(e.target.value)}
                  />
                </label>
                <label className="block flex-1 space-y-1.5">
                  <span className="text-xs text-[var(--text-muted)]">
                    开始时间
                  </span>
                  <input
                    className="field"
                    type="time"
                    value={createTime}
                    onChange={(e) => setCreateTime(e.target.value)}
                  />
                </label>
                <label className="block flex-1 space-y-1.5">
                  <span className="text-xs text-[var(--text-muted)]">
                    时长（分钟，最多 12 小时）
                  </span>
                  <input
                    className="field"
                    type="number"
                    min={5}
                    max={MAX_AUCTION_DURATION_MINUTES}
                    value={createDuration}
                    onChange={(e) => setCreateDuration(Number(e.target.value))}
                  />
                </label>
                <label className="block flex-1 space-y-1.5">
                  <span className="text-xs text-[var(--text-muted)]">
                    本场税率（管理费）（{auctionTaxRangeLabel()}）
                  </span>
                  <input
                    className="field"
                    type="number"
                    min={0}
                    max={MAX_AUCTION_TAX_PERCENT}
                    step={0.1}
                    value={createTaxPercent}
                    onChange={(e) => setCreateTaxPercent(Number(e.target.value))}
                  />
                </label>
                <button
                  type="button"
                  className="btn-primary sm:max-w-[140px]"
                  disabled={busy}
                  onClick={createSession}
                >
                  保存
                </button>
              </div>
            </section>

            <section className="overflow-hidden rounded-2xl border border-[var(--border-soft)] bg-[rgba(18,22,34,0.95)]">
              <div className="border-b border-[var(--border-soft)] px-4 py-3 text-sm text-[var(--text-muted)]">
                场次列表（{sessions.length}）
              </div>
              <ul className="divide-y divide-[var(--border-soft)]">
                {sessions.length === 0 && (
                  <li className="px-4 py-8 text-sm text-[var(--text-muted)]">
                    暂无场次。请先在上方新建并保存。
                  </li>
                )}
                {sessions.map((s) => {
                  const label = formatBeijingSessionLabel(
                    s.scheduledStart || s.startedAt,
                  );
                  const canEdit = isSessionEditable(s.status);
                  return (
                    <li
                      key={s.id}
                      className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <button
                        type="button"
                        className="min-w-0 flex-1 text-left"
                        onClick={() => openSession(s.id)}
                      >
                        <p className="font-medium text-[var(--text-primary)]">
                          {label}
                        </p>
                        <p className="mt-1 text-xs text-[var(--text-muted)]">
                          时长 {s.durationMinutes} 分钟 · 拍品 {s.itemCount} 件
                          · 税率（管理费） {(s.taxRate * 100).toFixed(1)}% · 点击进入
                        </p>
                      </button>
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded-full px-2.5 py-1 text-xs ${statusTone(s.status)}`}
                        >
                          {sessionLifecycleLabel(s.status)}
                        </span>
                        {s.status === "ended" && (
                          <button
                            type="button"
                            className="rounded-full bg-[#e23d4a] px-3 py-1 text-xs font-semibold disabled:opacity-50"
                            disabled={busy}
                            onClick={() => void openReauction(s.id)}
                          >
                            重拍
                          </button>
                        )}
                        {canEdit && (
                          <button
                            type="button"
                            className="btn-ghost text-xs text-[var(--accent-crimson)]"
                            disabled={busy}
                            onClick={() => deleteSession(s.id, label)}
                          >
                            删除
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          </>
        ) : (
          <>
            <section className="mb-5 rounded-2xl border border-[var(--border-soft)] bg-[rgba(18,22,34,0.95)] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-sm text-[var(--text-muted)]">当前场次</p>
                  <h2 className="mt-1 text-xl font-semibold">
                    {formatBeijingSessionLabel(
                      session?.scheduledStart || session?.startedAt,
                    )}
                  </h2>
                </div>
                {session && (
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded-full px-2.5 py-1 text-xs ${statusTone(session.status)}`}
                    >
                      {sessionLifecycleLabel(session.status)}
                    </span>
                    {session.status === "ended" && (
                      <button
                        type="button"
                        className="rounded-full bg-[#e23d4a] px-3 py-1 text-xs font-semibold"
                        onClick={() =>
                          document.getElementById("reauction-panel")?.scrollIntoView({
                            behavior: "smooth",
                            block: "start",
                          })
                        }
                      >
                        重拍
                      </button>
                    )}
                  </div>
                )}
              </div>

              {editable ? (
                <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
                  <label className="block flex-1 space-y-1.5">
                    <span className="text-xs text-[var(--text-muted)]">日期</span>
                    <input
                      className="field"
                      type="date"
                      value={editDate}
                      onChange={(e) => setEditDate(e.target.value)}
                    />
                  </label>
                  <label className="block flex-1 space-y-1.5">
                    <span className="text-xs text-[var(--text-muted)]">
                      开始时间
                    </span>
                    <input
                      className="field"
                      type="time"
                      value={editTime}
                      onChange={(e) => setEditTime(e.target.value)}
                    />
                  </label>
                  <label className="block flex-1 space-y-1.5">
                    <span className="text-xs text-[var(--text-muted)]">
                      时长（分钟，最多 12 小时）
                    </span>
                    <input
                      className="field"
                      type="number"
                      min={5}
                      max={MAX_AUCTION_DURATION_MINUTES}
                      value={editDuration}
                      onChange={(e) => setEditDuration(Number(e.target.value))}
                    />
                  </label>
                  <label className="block flex-1 space-y-1.5">
                    <span className="text-xs text-[var(--text-muted)]">
                      本场税率（管理费）（{auctionTaxRangeLabel()}）
                    </span>
                    <input
                      className="field"
                      type="number"
                      min={0}
                      max={MAX_AUCTION_TAX_PERCENT}
                      step={0.1}
                      value={taxPercent}
                      onChange={(e) => setTaxPercent(Number(e.target.value))}
                    />
                  </label>
                  <button
                    type="button"
                    className="btn-primary sm:max-w-[140px]"
                    disabled={busy}
                    onClick={saveSchedule}
                  >
                    保存更改
                  </button>
                </div>
              ) : (
                <p className="mt-3 text-sm text-[var(--text-muted)]">
                  本场税率（管理费）{" "}
                  {((session?.taxRate ?? 0) * 100).toFixed(1)}%。
                  进行中 / 已完成场次的时间设置不可更改。
                  {session?.status === "ended" &&
                    " 要再拍一轮，请在下方设置新时间后重拍。"}
                  {session?.status === "live" && (
                    <span className="ml-2">
                      剩余 {formatCountdown(room?.remainingSeconds ?? null)}
                    </span>
                  )}
                </p>
              )}

              <div className="mt-4 flex flex-wrap gap-2">
                {editable && (
                  <>
                    <button
                      type="button"
                      className="rounded-xl bg-[#e23d4a] px-4 py-2 text-sm font-semibold disabled:opacity-50"
                      disabled={busy}
                      onClick={() => sessionAction("start")}
                    >
                      立即开始拍卖
                    </button>
                    <button
                      type="button"
                      className="btn-ghost text-sm text-[var(--accent-crimson)]"
                      disabled={busy}
                      onClick={() =>
                        deleteSession(
                          selectedId,
                          formatBeijingSessionLabel(
                            session?.scheduledStart || session?.startedAt,
                          ),
                        )
                      }
                    >
                      删除场次
                    </button>
                  </>
                )}
                {session?.status === "live" && (
                  <button
                    type="button"
                    className="btn-ghost text-sm"
                    disabled={busy}
                    onClick={() => sessionAction("end")}
                  >
                    {items.some(
                      (item) =>
                        item.status === "voting" || item.status === "rolling",
                    )
                      ? "出价已截止（投票/掷点进行中）"
                      : "结束拍卖"}
                  </button>
                )}
              </div>
              {session?.status === "ended" && (
                <div
                  id="reauction-panel"
                  className="mt-4 rounded-xl border border-[var(--border-soft)] bg-[#121722] p-3"
                >
                  <p className="text-sm font-medium">重拍</p>
                  <p className="mt-1 text-xs text-[var(--text-muted)]">
                    另开一场，勾选要再拍的东西，或直接全部重拍。原场成交和分红保留。税率（管理费）沿用本场{" "}
                    {((session.taxRate ?? 0) * 100).toFixed(1)}
                    %，新场次里还可以改。
                  </p>
                  <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end">
                    <label className="block flex-1 space-y-1.5">
                      <span className="text-xs text-[var(--text-muted)]">
                        新日期
                      </span>
                      <input
                        className="field"
                        type="date"
                        value={reDate}
                        onChange={(e) => setReDate(e.target.value)}
                      />
                    </label>
                    <label className="block flex-1 space-y-1.5">
                      <span className="text-xs text-[var(--text-muted)]">
                        新开始时间
                      </span>
                      <input
                        className="field"
                        type="time"
                        value={reTime}
                        onChange={(e) => setReTime(e.target.value)}
                      />
                    </label>
                    <label className="block flex-1 space-y-1.5">
                      <span className="text-xs text-[var(--text-muted)]">
                        时长（分钟，最多 12 小时）
                      </span>
                      <input
                        className="field"
                        type="number"
                        min={5}
                        max={MAX_AUCTION_DURATION_MINUTES}
                        value={reDuration}
                        onChange={(e) => setReDuration(Number(e.target.value))}
                      />
                    </label>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="rounded-xl bg-[#e23d4a] px-4 py-2 text-sm font-semibold disabled:opacity-50"
                      disabled={busy || items.length === 0}
                      onClick={() => reauction("all")}
                    >
                      全部重拍
                    </button>
                    <button
                      type="button"
                      className="btn-ghost text-sm"
                      disabled={busy || reauctionIds.length === 0}
                      onClick={() => reauction("selected")}
                    >
                      重拍所选（{reauctionIds.length}）
                    </button>
                  </div>
                </div>
              )}
            </section>

            {editable && (
              <AddAuctionItemForm
                members={initialMembers}
                sessionId={selectedId}
                previousMemberIds={previousMemberIds}
                previousMemberNames={latestItem?.dividendMemberNames ?? []}
                previousAlliance={latestItem?.alliance ?? null}
                onCreated={() => {
                  setMessage("拍品已添加");
                  void loadDetail(selectedId);
                }}
              />
            )}

            {session?.status === "ended" && items.length > 0 && (
              <div className="mt-5">
                <AuctionResultsByWinner
                  items={items}
                  title="拍品结果"
                  onOpenItem={(payload) => setViewer(payload)}
                  winnerExtra={(group) => {
                    const paid = (room?.paidWinnerKeys ?? []).includes(group.key);
                    return (
                      <button
                        type="button"
                        aria-pressed={paid}
                        disabled={payingKey === group.key}
                        className="rounded-lg px-3 py-1.5 text-xs font-semibold"
                        style={
                          paid
                            ? {
                                border: "1px solid #e3c56a",
                                color: "#2a1c08",
                                background:
                                  "linear-gradient(180deg, #ffe7a8, #e3c56a 55%, #a8842a)",
                              }
                            : {
                                border: "1px solid #8d6a32",
                                color: "#f3e2b0",
                                background:
                                  "linear-gradient(180deg, #3a3122, #241c12)",
                              }
                        }
                        onClick={() => void toggleWinnerPaid(group.key)}
                      >
                        {paid ? "已付" : "未付"}
                      </button>
                    );
                  }}
                  itemExtra={(item) =>
                    item.status === "sold" ? (
                      <button
                        type="button"
                        aria-pressed={item.handedOut}
                        disabled={handingId === item.id}
                        className="rounded-lg px-3 py-1.5 text-xs font-semibold"
                        style={
                          item.handedOut
                            ? {
                                border: "1px solid #e3c56a",
                                color: "#2a1c08",
                                background:
                                  "linear-gradient(180deg, #ffe7a8, #e3c56a 55%, #a8842a)",
                              }
                            : {
                                border: "1px solid #8d6a32",
                                color: "#f3e2b0",
                                background:
                                  "linear-gradient(180deg, #3a3122, #241c12)",
                              }
                        }
                        onClick={() => void toggleHanded(item)}
                      >
                        {item.handedOut ? "已发" : "未发"}
                      </button>
                    ) : null
                  }
                />
              </div>
            )}

            <section className="mt-5 overflow-hidden rounded-2xl border border-[var(--border-soft)] bg-[rgba(18,22,34,0.95)]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-soft)] px-4 py-3 text-sm text-[var(--text-muted)]">
                <span>
                  {editable ? "本场拍品" : "拍品记录"}（{items.length}）
                </span>
                {session?.status === "ended" && items.length > 0 && (
                  <button
                    type="button"
                    className="text-xs text-[var(--text-primary)]"
                    onClick={() =>
                      setReauctionIds((prev) =>
                        prev.length === items.length
                          ? []
                          : items.map((item) => item.id),
                      )
                    }
                  >
                    {reauctionIds.length === items.length ? "取消全选" : "全选"}
                  </button>
                )}
              </div>
              <ul className="divide-y divide-[var(--border-soft)]">
                {items.length === 0 && (
                  <li className="px-4 py-6 text-sm text-[var(--text-muted)]">
                    {editable
                      ? "尚未添加拍品，请在上方添加。"
                      : "该场次没有拍品记录。"}
                  </li>
                )}
                {items.map((item) => {
                  const q = qualityMeta(item.quality);
                  const canEdit =
                    editable &&
                    (item.status === "pending" || item.status === "cancelled");
                  const editing = editingId === item.id;
                  const earlier = items
                    .filter((other) => other.id !== item.id)
                    .sort((a, b) => b.id - a.id)
                    .find(
                      (other) =>
                        (other.dividendMemberIds?.length ?? 0) > 0 ||
                        (other.dividendMemberNames?.length ?? 0) > 0,
                    );
                  const editCopyIds = earlier
                    ? resolveCopyMemberIds(
                        editRoster,
                        earlier.dividendMemberIds ?? [],
                        earlier.dividendMemberNames ?? [],
                      )
                    : [];
                  return (
                    <li key={item.id} className="flex flex-col gap-3 px-4 py-3">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex items-center gap-3">
                          {session?.status === "ended" && (
                            <label className="flex shrink-0 items-center">
                              <input
                                type="checkbox"
                                checked={reauctionIds.includes(item.id)}
                                onChange={() => toggleReauction(item.id)}
                                aria-label={`重拍 ${item.name}`}
                              />
                            </label>
                          )}
                          <AuctionItemThumb
                            itemId={item.id}
                            imageData={item.imageData}
                            hasImage={item.hasImage}
                            name={item.name}
                            quality={item.quality}
                            className="h-12 w-12"
                            onOpen={(payload) =>
                              setViewer({
                                ...payload,
                                detail: `${isPinkAuction(item.quality) ? "特殊粉色限价" : "起拍"} ¥${item.bidMin ?? item.startPrice} · ${auctionItemStatusLabel(item.status)}${
                                  item.soldPrice != null
                                    ? ` · 成交 ¥${item.soldPrice}`
                                    : ""
                                }`,
                              })
                            }
                          />
                          <div>
                            <p className="flex flex-wrap items-center gap-2 font-medium">
                              <span
                                className="mr-2 inline-block h-2.5 w-2.5 rounded-full"
                                style={{ background: q.color }}
                              />
                              {item.name}
                              <AllianceTag alliance={item.alliance} />
                            </p>
                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                              {isPinkAuction(item.quality) ? (
                                <>
                                  <LotPriceChip
                                    clickable={canEdit}
                                    onClick={() => beginEditItem(item)}
                                  >
                                    低限 ¥{item.bidMin ?? item.startPrice}
                                  </LotPriceChip>
                                  <LotPriceChip
                                    clickable={canEdit}
                                    onClick={() => beginEditItem(item)}
                                  >
                                    高限 ¥{item.bidMax ?? "-"}
                                  </LotPriceChip>
                                </>
                              ) : (
                                <>
                                  <LotPriceChip
                                    clickable={canEdit}
                                    onClick={() => beginEditItem(item)}
                                  >
                                    起拍 ¥{item.startPrice}
                                  </LotPriceChip>
                                  <LotPriceChip
                                    clickable={canEdit}
                                    onClick={() => beginEditItem(item)}
                                  >
                                    加价 ¥{item.bidIncrement}
                                  </LotPriceChip>
                                  <LotPriceChip
                                    clickable={canEdit}
                                    onClick={() => beginEditItem(item)}
                                  >
                                    {item.priceCap != null
                                      ? `限价 ¥${item.priceCap}`
                                      : "不限价"}
                                  </LotPriceChip>
                                </>
                              )}
                              <span className="text-xs text-[var(--text-muted)]">
                                {auctionItemStatusLabel(item.status)}
                                {item.soldPrice != null
                                  ? ` · 成交 ¥${item.soldPrice}`
                                  : ""}
                                {item.remainingSeconds != null
                                  ? ` · 本件剩余 ${formatCountdown(item.remainingSeconds)}`
                                  : ""}
                              </span>
                              {(item.dividendMemberIds?.length ?? 0) > 0 && (
                                <LotPriceChip
                                  clickable={canEdit}
                                  onClick={() => beginEditItem(item)}
                                >
                                  {isPinkAuction(item.quality)
                                    ? `参与者 ${item.dividendMemberIds.length} 人`
                                    : `分红 ${item.dividendMemberIds.length} 人`}
                                </LotPriceChip>
                              )}
                            </div>
                            <ItemPriceStatsLine
                              stats={item.priceStats}
                              className="mt-1"
                            />
                          </div>
                        </div>
                        {canEdit && (
                          <div className="flex shrink-0 items-center gap-2">
                            <button
                              type="button"
                              className="btn-ghost text-sm"
                              onClick={() => beginEditItem(item)}
                            >
                              编辑
                            </button>
                            <button
                              type="button"
                              className="btn-ghost text-sm text-[var(--accent-crimson)]"
                              onClick={() => removeItem(item.id)}
                            >
                              删除
                            </button>
                          </div>
                        )}
                      </div>
                      {editing && (
                        <div className="grid gap-3 rounded-xl border border-[var(--border-soft)] bg-[#0f1320] p-3 sm:grid-cols-2">
                          <label className="block space-y-1 sm:col-span-2">
                            <span className="text-xs text-[var(--text-muted)]">
                              拍品名称
                            </span>
                            <input
                              className="field !py-2"
                              value={editName}
                              onChange={(e) => setEditName(e.target.value)}
                            />
                          </label>
                          <div className="flex flex-wrap gap-2 sm:col-span-2">
                            {!QUALITY_OPTIONS.some((opt) => opt.value === editQuality) && (
                              <button
                                type="button"
                                className="flex items-center gap-1.5 rounded-lg border border-white/35 bg-[#2a3350] px-2 py-1 text-xs"
                              >
                                <span
                                  className="h-2.5 w-2.5 rounded-full"
                                  style={{
                                    background: qualityMeta(editQuality).color,
                                  }}
                                />
                                {qualityMeta(editQuality).label}
                              </button>
                            )}
                            {QUALITY_OPTIONS.map((opt) => {
                              const active = editQuality === opt.value;
                              return (
                                <button
                                  key={opt.value}
                                  type="button"
                                  className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs ${
                                    active
                                      ? "border-white/35 bg-[#2a3350]"
                                      : "border-[var(--border-soft)] text-[var(--text-muted)]"
                                  }`}
                                  onClick={() => setEditQuality(opt.value)}
                                >
                                  <span
                                    className="h-2.5 w-2.5 rounded-full"
                                    style={{ background: opt.color }}
                                  />
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>
                          <div className="flex flex-wrap gap-2 sm:col-span-2">
                            {AUCTION_ALLIANCES.map((opt) => {
                              const active = editAlliance === opt.value;
                              return (
                                <button
                                  key={opt.value}
                                  type="button"
                                  className={`rounded-lg border px-2 py-1 text-xs ${
                                    active
                                      ? "border-white/35 bg-[#2a3350] text-[var(--accent-gold)]"
                                      : "border-[var(--border-soft)] text-[var(--text-muted)]"
                                  }`}
                                  onClick={() => setEditAlliance(opt.value)}
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>
                          {isPinkAuction(editQuality) ? (
                            <>
                              <label className="block space-y-1">
                                <span className="text-xs text-[var(--text-muted)]">
                                  低限价 ¥
                                </span>
                                <input
                                  className="field !py-2"
                                  type="number"
                                  min={1}
                                  value={editBidMin}
                                  onChange={(e) =>
                                    setEditBidMin(Number(e.target.value))
                                  }
                                />
                              </label>
                              <label className="block space-y-1">
                                <span className="text-xs text-[var(--text-muted)]">
                                  高限价 ¥
                                </span>
                                <input
                                  className="field !py-2"
                                  type="number"
                                  min={1}
                                  value={editBidMax}
                                  onChange={(e) =>
                                    setEditBidMax(Number(e.target.value))
                                  }
                                />
                              </label>
                            </>
                          ) : (
                            <>
                              <label className="block space-y-1">
                                <span className="text-xs text-[var(--text-muted)]">
                                  起拍价 ¥
                                </span>
                                <input
                                  className="field !py-2"
                                  type="number"
                                  min={1}
                                  value={editStartPrice}
                                  onChange={(e) =>
                                    setEditStartPrice(Number(e.target.value))
                                  }
                                />
                              </label>
                              <label className="block space-y-1">
                                <span className="text-xs text-[var(--text-muted)]">
                                  加价幅度 ¥
                                </span>
                                <input
                                  className="field !py-2"
                                  type="number"
                                  min={1}
                                  value={editBidIncrement}
                                  onChange={(e) =>
                                    setEditBidIncrement(Number(e.target.value))
                                  }
                                />
                              </label>
                              <label className="block space-y-1 sm:col-span-2">
                                <span className="text-xs text-[var(--text-muted)]">
                                  限价 ¥（空着不限）
                                </span>
                                <input
                                  className="field !py-2"
                                  type="number"
                                  min={1}
                                  placeholder="不填则不限"
                                  value={editPriceCap}
                                  onChange={(e) => setEditPriceCap(e.target.value)}
                                  aria-label="限价金额"
                                />
                              </label>
                            </>
                          )}
                          <div className="grid gap-3 sm:col-span-2 lg:grid-cols-[1.4fr_1fr]">
                            <div className="rounded-xl border border-[var(--border-soft)] bg-[#121826] p-3">
                              <div className="mb-2 flex flex-wrap items-center gap-2">
                                <CopyPreviousParticipantsButton
                                  count={editCopyIds.length}
                                  onCopy={() => setEditMemberIds(editCopyIds)}
                                />
                                <button
                                  type="button"
                                  className={`rounded-lg px-3 py-1.5 text-xs ${editMemberTab === "members" ? "bg-[#2a3350] text-white" : "text-[var(--text-muted)]"}`}
                                  onClick={() => setEditMemberTab("members")}
                                >
                                  {isPinkAuction(editQuality)
                                    ? `参与者名单 (${editRoster.length})`
                                    : `分红成员 (${editRoster.length})`}
                                </button>
                                <button
                                  type="button"
                                  className={`rounded-lg px-3 py-1.5 text-xs ${editMemberTab === "ocr" ? "bg-[#2a3350] text-white" : "text-[var(--text-muted)]"}`}
                                  onClick={() => setEditMemberTab("ocr")}
                                >
                                  粘贴图片识别
                                </button>
                              </div>
                              {editMemberTab === "members" ? (
                                <div className="space-y-2">
                                  <input
                                    className="field !py-2 text-sm"
                                    value={editMemberQuery}
                                    onChange={(e) =>
                                      setEditMemberQuery(e.target.value)
                                    }
                                    placeholder="搜索名字"
                                  />
                                  <div className="flex max-h-40 flex-wrap gap-2 overflow-y-auto">
                                    {editVisibleRoster.length === 0 ? (
                                      <p className="text-sm text-[var(--text-muted)]">
                                        没有叫这个名字的成员
                                      </p>
                                    ) : (
                                      editVisibleRoster.map((member) => {
                                        const active = editMemberIds.includes(
                                          member.id,
                                        );
                                        return (
                                          <button
                                            key={member.id}
                                            type="button"
                                            className={`member-chip !py-2 ${active ? "!border-[rgba(123,108,255,0.55)] !bg-[#2a3350]" : ""}`}
                                            onClick={() =>
                                              toggleEditMember(member.id)
                                            }
                                          >
                                            <LockIcon />
                                            <span className="text-sm">
                                              {member.name}
                                            </span>
                                          </button>
                                        );
                                      })
                                    )}
                                  </div>
                                </div>
                              ) : (
                                <ParticipantOcrPanel
                                  roster={editRoster}
                                  selectedIds={editMemberIds}
                                  onAddMember={(id) =>
                                    setEditMemberIds((prev) =>
                                      prev.includes(id) ? prev : [...prev, id],
                                    )
                                  }
                                  onAddMembers={(ids) =>
                                    setEditMemberIds((prev) => {
                                      const next = new Set(prev);
                                      ids.forEach((id) => next.add(id));
                                      return [...next];
                                    })
                                  }
                                  resetNonce={editOcrNonce}
                                  copyPreviousCount={editCopyIds.length}
                                  onCopyPrevious={() =>
                                    setEditMemberIds(editCopyIds)
                                  }
                                />
                              )}
                            </div>
                            <div className="rounded-xl border border-[var(--border-soft)] bg-[#121826] p-3">
                              <p className="mb-2 text-xs text-[var(--text-muted)]">
                                {isPinkAuction(editQuality)
                                  ? `已选参与者 (${editSelectedMembers.length})`
                                  : `已选分红 (${editSelectedMembers.length})`}
                              </p>
                              {editSelectedMembers.length === 0 ? (
                                <p className="text-sm text-[var(--text-muted)]">
                                  请点选或识别分红成员
                                </p>
                              ) : (
                                <div className="flex max-h-40 flex-wrap gap-2 overflow-y-auto">
                                  {editSelectedMembers.map((m) => (
                                    <button
                                      key={m.id}
                                      type="button"
                                      className="rounded-lg bg-[#24304a] px-2.5 py-1 text-xs"
                                      onClick={() => toggleEditMember(m.id)}
                                      title="点击移除"
                                    >
                                      {m.name} ×
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                          <div className="flex gap-2 sm:col-span-2">
                            <button
                              type="button"
                              className="rounded-xl bg-[#e23d4a] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                              disabled={busy}
                              onClick={() => void saveEditItem(item.id)}
                            >
                              {busy ? "保存中…" : "保存修改"}
                            </button>
                            <button
                              type="button"
                              className="btn-ghost text-sm"
                              onClick={() => setEditingId(null)}
                            >
                              取消
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>

            {session?.status === "ended" && (
              <div className="mt-5">
                <DividendReportView
                  report={
                    dividendReport ??
                    ({
                      session,
                      calculated: false,
                      taxRate: taxPercent / 100,
                      itemGroups: [],
                      totals: [],
                      summary: {
                        soldCount: 0,
                        grossSales: 0,
                        taxRate: taxPercent / 100,
                        taxTotal: 0,
                        dividendPool: 0,
                        payoutTotal: 0,
                        temporaryTotal: 0,
                      },
                      belowThresholdMemberIds: [],
                    } satisfies DividendReport)
                  }
                  members={initialMembers}
                  editable
                  busy={busy}
                  taxPercent={taxPercent}
                  onTaxPercentChange={setTaxPercent}
                  onCalculate={calculateDividends}
                  onSetItemMembers={setItemDividendMembers}
                  onLockPower={() => void updateDividendPower("lockPower")}
                  onUnlockPower={() => void updateDividendPower("unlockPower")}
                  onRefreshPower={() => void updateDividendPower("refreshPower")}
                />
              </div>
            )}
          </>
        )}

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
