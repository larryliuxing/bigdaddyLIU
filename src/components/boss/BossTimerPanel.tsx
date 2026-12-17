"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Boss, BossRoomState, SessionUser } from "@/lib/types";
import { formatBeijingDateTime } from "@/lib/auction/client";
import { BossDropsLightbox } from "@/components/boss/BossDropsViewer";
import { playBossKillSound } from "@/lib/boss/killSound";
import {
  playLaiLaLaoDi,
  resetBossSpawnSoundCache,
  unlockBossSpawnSound,
} from "@/lib/boss/spawnSound";
import { DanmakuToggle, TipDanmaku } from "@/components/DanmakuTips";

const POLL_MS = 1500;
const TICK_MS = 1000;
const POPUP_MS = 4000;
const URGENT_SECONDS = 60;

const SPARKS = [
  { sx: "-48px", sy: "-36px", left: "48%", top: "40%", delay: "0ms" },
  { sx: "52px", sy: "-28px", left: "52%", top: "38%", delay: "40ms" },
  { sx: "-36px", sy: "44px", left: "46%", top: "48%", delay: "80ms" },
  { sx: "44px", sy: "40px", left: "54%", top: "50%", delay: "120ms" },
];

function rateTag(spawnRate: number) {
  if (spawnRate >= 100) return { label: "金", tier: "gold", color: "#e3c56a" };
  if (spawnRate >= 50) return { label: "紫", tier: "purple", color: "#c4b5fd" };
  return { label: "粉", tier: "pink", color: "#f0abfc" };
}

/** 后台选了金色就显示金色。紫、粉仍按刷新概率，避免已有格子变色。 */
function bossTag(color: string | null | undefined, spawnRate: number) {
  const c = (color || "").toLowerCase();
  if (c === "#e8a84a" || c === "#e3c56a" || c === "gold") {
    return { label: "金", tier: "gold", color: "#e3c56a" };
  }
  return rateTag(spawnRate);
}

function formatTrackerRemain(remain: number | null, ready: boolean) {
  if (remain == null) return "未设置";
  if (ready) return "已出现";
  const hours = Math.floor(remain / 3600);
  const minutes = Math.floor((remain % 3600) / 60);
  const seconds = remain % 60;
  if (hours > 0) return `${hours}小时${minutes}分`;
  if (minutes > 0) return `${minutes}分钟`;
  return `${seconds}秒`;
}

function formatSpawnWhen(iso: string | null) {
  if (!iso) return "时间未设置";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "时间未设置";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Shanghai",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const pick = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${pick("month")}月${pick("day")}日 ${pick("hour")}:${pick("minute")}`;
}

function clickerLine(boss: Boss) {
  if (boss.activeRound) {
    const names = boss.activeRound.votes.map((vote) => vote.memberName);
    return { k: "在点", v: names.length ? names.join("、") : "等待" };
  }
  if (!boss.lastMark) return { k: "上次", v: "还没有" };
  if (boss.lastMark.source === "admin") {
    return { k: "上次", v: boss.lastMark.adminName || "管理员" };
  }
  const names = boss.lastMark.members.map((person) => person.memberName);
  return { k: "上次", v: names.length ? names.join("、") : "还没有" };
}

function lastMarkTitle(boss: Boss) {
  if (!boss.lastMark) return "";
  if (boss.lastMark.source === "admin") {
    return `管理员维护（${boss.lastMark.adminName || "管理员"}）`;
  }
  if (!boss.lastMark.members.length) return "";
  return boss.lastMark.members.map((m) => m.memberName).join("、");
}

function BossCard({
  boss,
  canMark,
  onVote,
  busy,
  onOpenDrops,
  soundOn,
  onSpawnReady,
  now,
}: {
  boss: Boss;
  canMark: boolean;
  onVote: (bossId: number, voteType: "killed" | "not_spawned") => void;
  busy: boolean;
  onOpenDrops: (boss: Boss) => void;
  soundOn: boolean;
  onSpawnReady: (boss: Boss) => void;
  now: number;
  voteNeed: number;
}) {
  const [burstKey, setBurstKey] = useState(0);
  const [killKey, setKillKey] = useState(0);
  const [pending, setPending] = useState<null | "killed" | "not_spawned">(null);
  const prevRemain = useRef<number | null>(null);
  const armed = useRef(false);
  const lastSpawnAt = useRef(boss.nextSpawnAt);

  if (lastSpawnAt.current !== boss.nextSpawnAt) {
    lastSpawnAt.current = boss.nextSpawnAt;
    armed.current = false;
    prevRemain.current = null;
  }

  const remain = boss.nextSpawnAt
    ? Math.max(
        0,
        Math.floor((new Date(boss.nextSpawnAt).getTime() - now) / 1000),
      )
    : null;

  useEffect(() => {
    if (remain == null) {
      prevRemain.current = null;
      return;
    }
    if (remain > 0) {
      armed.current = true;
      prevRemain.current = remain;
      return;
    }
    if (
      armed.current &&
      prevRemain.current != null &&
      prevRemain.current > 0
    ) {
      armed.current = false;
      setBurstKey((k) => k + 1);
      onSpawnReady(boss);
      if (soundOn) playLaiLaLaoDi();
    }
    prevRemain.current = 0;
  }, [remain, boss, soundOn, onSpawnReady]);

  // Clear burst DOM after animation to avoid lingering overlays
  useEffect(() => {
    if (!burstKey) return;
    const t = window.setTimeout(() => setBurstKey(0), 2300);
    return () => window.clearTimeout(t);
  }, [burstKey]);

  useEffect(() => {
    if (!killKey) return;
    const t = window.setTimeout(() => setKillKey(0), 900);
    return () => window.clearTimeout(t);
  }, [killKey]);

  useEffect(() => {
    if (!pending) return;
    const t = window.setTimeout(() => setPending(null), 8000);
    return () => window.clearTimeout(t);
  }, [pending]);

  function confirmPending() {
    if (!pending || busy) return;
    const kind = pending;
    setPending(null);
    if (kind === "killed") {
      setKillKey((key) => key + 1);
      if (soundOn) void playBossKillSound();
    }
    onVote(boss.id, kind);
  }

  const markTitle = lastMarkTitle(boss);
  const hasDrops = Boolean(boss.hasDropsImage || boss.dropsImage || boss.dropsNote);
  const isReady = remain === 0 && Boolean(boss.nextSpawnAt);
  const isUrgent = remain != null && remain > 0 && remain <= URGENT_SECONDS;
  const tag = bossTag(boss.color, boss.spawnRate);
  const spawnWhen = formatSpawnWhen(boss.nextSpawnAt);
  const clickers = clickerLine(boss);
  const remainText = formatTrackerRemain(remain, isReady);
  const remainLine =
    remain != null && !isReady ? `还剩 ${remainText}` : remainText;
  const whenLine =
    spawnWhen === "时间未设置" ? spawnWhen : `${spawnWhen} 刷新`;

  return (
    <article
      className={`boss-card boss-tile boss-tier-${tag.tier} flex min-w-0 flex-col ${isReady ? "is-ready" : ""} ${isUrgent ? "is-urgent" : ""}`}
      style={{ ["--boss-fx" as string]: tag.color }}
      title={[
        `刷新率 ${boss.spawnRate}%`,
        `最后击杀 ${formatBeijingDateTime(boss.lastKillAt)}`,
        `下次刷新 ${formatBeijingDateTime(boss.nextSpawnAt)}`,
        markTitle ? `上次记录 ${markTitle}` : "",
      ]
        .filter(Boolean)
        .join(" · ")}
    >
      {burstKey > 0 && (
        <>
          <span key={`burst-${burstKey}`} className="boss-burst" />
          {SPARKS.map((s, i) => (
            <span
              key={`spark-${burstKey}-${i}`}
              className="boss-spark"
              style={{
                left: s.left,
                top: s.top,
                ["--sx" as string]: s.sx,
                ["--sy" as string]: s.sy,
                animationDelay: s.delay,
              }}
            />
          ))}
          <span key={`banner-${burstKey}`} className="boss-ready-banner">
            来啦老弟！
          </span>
        </>
      )}

      {killKey > 0 && (
        <>
          <span key={`kill-flash-${killKey}`} className="boss-kill-flash" />
          <span key={`kill-stamp-${killKey}`} className="boss-kill-stamp">
            已击杀
          </span>
        </>
      )}

      <span className="boss-fx" aria-hidden />

      <div className="flex min-w-0 items-center justify-between gap-1">
        <h3 className="boss-name truncate font-semibold text-[#f6edd4]">
          {boss.name}
        </h3>
        <span className="boss-rarity shrink-0" style={{ color: tag.color }}>
          {tag.label} {boss.spawnRate}%
        </span>
        <button
          type="button"
          className="boss-drop shrink-0"
          disabled={!hasDrops}
          title={hasDrops ? "查看掉落说明" : "暂无掉落说明"}
          onClick={() => onOpenDrops(boss)}
        >
          掉落
        </button>
      </div>

      <div className="boss-body">
        <p className="boss-line boss-countdown">{remainLine}</p>
        <p className="boss-line boss-when">{whenLine}</p>
      </div>
      <p className="boss-fact" title={markTitle || clickers.v}>
        <span className="boss-fact-k">{clickers.k}</span>
        <span className="boss-fact-v">{clickers.v}</span>
      </p>

      {canMark && (
        <div className="boss-acts">
          {pending ? (
            <>
              <p className="boss-confirm-note">
                确认把「{boss.name}」记为
                {pending === "killed" ? "已击杀" : "未刷新"}？
              </p>
              <button
                type="button"
                className="boss-act boss-act-confirm"
                disabled={busy}
                onClick={confirmPending}
              >
                确认
              </button>
              <button
                type="button"
                className="boss-act boss-act-cancel"
                disabled={busy}
                onClick={() => setPending(null)}
              >
                取消
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="boss-act boss-act-kill"
                disabled={busy}
                onClick={() => setPending("killed")}
              >
                已击杀
              </button>
              <button
                type="button"
                className="boss-act boss-act-miss"
                disabled={busy}
                onClick={() => setPending("not_spawned")}
              >
                未刷新
              </button>
            </>
          )}
        </div>
      )}
    </article>
  );
}

function isTerminalVoteLog(message: string) {
  return /成功生效|已生效（|已生效，|超时未通过|反对「|管理员维护|投票失败|自动记为未刷新/.test(
    message,
  );
}

/** Member-facing BOSS timer. Admin CRUD lives under /admin/boss. */
export function BossTimerPanel({
  member,
  canMarkBoss = false,
  compact = false,
}: {
  member: Extract<SessionUser, { type: "member" }> | null;
  canMarkBoss?: boolean;
  compact?: boolean;
}) {
  const [room, setRoom] = useState<BossRoomState | null>(null);
  const [canMark, setCanMark] = useState(canMarkBoss);
  const [now, setNow] = useState(() => Date.now());
  const [chatInput, setChatInput] = useState("");
  const [error, setError] = useState("");
  const [popup, setPopup] = useState<{
    text: string;
    tone: "ok" | "fail" | "info";
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [dropsBoss, setDropsBoss] = useState<Boss | null>(null);
  const [dropsLoading, setDropsLoading] = useState(false);
  const [soundOn, setSoundOn] = useState(true);
  const popupTimer = useRef<number | null>(null);
  const lastSystemId = useRef(0);
  const systemBootstrapped = useRef(false);
  const showPopupRef = useRef<
    (text: string, tone?: "ok" | "fail" | "info") => void
  >(() => {});
  const aliveRef = useRef(true);

  function showPopup(text: string, tone: "ok" | "fail" | "info" = "info") {
    if (popupTimer.current) window.clearTimeout(popupTimer.current);
    setPopup({ text, tone });
    popupTimer.current = window.setTimeout(() => {
      setPopup(null);
      popupTimer.current = null;
    }, POPUP_MS);
  }
  showPopupRef.current = showPopup;

  const handleSpawnReady = useRef((boss: Boss) => {
    showPopupRef.current(`「${boss.name}」来啦老弟！`, "ok");
  }).current;

  useEffect(() => {
    aliveRef.current = true;
    const unlock = () => unlockBossSpawnSound();
    window.addEventListener("pointerdown", unlock, { once: true });
    return () => {
      aliveRef.current = false;
      window.removeEventListener("pointerdown", unlock);
      if (popupTimer.current) window.clearTimeout(popupTimer.current);
    };
  }, []);

  // Shared clock — one timer for all cards
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(timer);
  }, []);

  // Lite poll (no drops images) with abort + overlap guard
  useEffect(() => {
    let alive = true;
    let inFlight: AbortController | null = null;

    const tick = async () => {
      if (inFlight) return;
      const ctrl = new AbortController();
      inFlight = ctrl;
      try {
        const res = await fetch("/api/boss", { signal: ctrl.signal });
        const data = await res.json();
        if (!alive || !res.ok) return;
        setRoom(data.room);
        if (typeof data.canMarkBoss === "boolean") {
          setCanMark(data.canMarkBoss);
        }
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return;
      } finally {
        inFlight = null;
      }
    };

    void tick();
    const timer = window.setInterval(() => {
      void tick();
    }, POLL_MS);

    return () => {
      alive = false;
      inFlight?.abort();
      window.clearInterval(timer);
    };
  }, []);

  // Only toast NEW terminal vote results (never replay history on enter)
  useEffect(() => {
    if (!room) return;
    const systems = room.chat?.filter((c) => c.memberName === "系统") ?? [];
    const last = systems[systems.length - 1];
    if (!systemBootstrapped.current) {
      systemBootstrapped.current = true;
      lastSystemId.current = last?.id ?? 0;
      return;
    }
    if (!last || last.id <= lastSystemId.current) return;
    lastSystemId.current = last.id;
    if (!isTerminalVoteLog(last.message)) return;
    const fail = /未通过|超时|失败/.test(last.message);
    showPopup(last.message, fail ? "fail" : "ok");
  }, [room]);

  async function openDrops(boss: Boss) {
    if (!boss.hasDropsImage && !boss.dropsImage && !boss.dropsNote) return;
    setDropsLoading(true);
    try {
      if (boss.dropsImage) {
        setDropsBoss(boss);
        return;
      }
      const res = await fetch(`/api/boss?dropsId=${boss.id}`);
      const data = await res.json();
      if (!res.ok) {
        showPopup(data.error || "加载掉落失败", "fail");
        return;
      }
      setDropsBoss({
        ...boss,
        dropsImage: data.dropsImage ?? null,
        dropsNote: data.dropsNote ?? boss.dropsNote,
        hasDropsImage: Boolean(data.dropsImage),
      });
    } catch {
      showPopup("加载掉落失败", "fail");
    } finally {
      setDropsLoading(false);
    }
  }

  async function vote(bossId: number, voteType: "killed" | "not_spawned") {
    setBusy(true);
    setError("");
    unlockBossSpawnSound();
    try {
      const res = await fetch("/api/boss/vote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bossId, voteType }),
      });
      const data = await res.json();
      if (!res.ok) {
        const msg = data.error || "标记失败";
        setError(msg);
        showPopup(msg, "fail");
        return;
      }
      setRoom(data.room);
      const systems =
        (data.room?.chat as BossRoomState["chat"] | undefined)?.filter(
          (c) => c.memberName === "系统",
        ) ?? [];
      const lastSystem = systems[systems.length - 1];
      if (lastSystem) lastSystemId.current = lastSystem.id;

      const label = voteType === "killed" ? "已击杀" : "未刷新";
      if (data.passed) {
        showPopup(
          lastSystem?.message || `「${label}」已生效`,
          "ok",
        );
      } else {
        showPopup(
          lastSystem?.message ||
            `已投票「${label}」，等待其他人同意，或 10 秒无人反对即生效`,
          "info",
        );
      }
    } catch {
      setError("网络错误");
      showPopup("网络错误，标记失败", "fail");
    } finally {
      setBusy(false);
    }
  }

  async function sendChat(e: React.FormEvent) {
    e.preventDefault();
    if (!chatInput.trim()) return;
    const res = await fetch("/api/boss/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: chatInput }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "发送失败");
      return;
    }
    setChatInput("");
    setRoom(data.room);
  }

  function goHome() {
    aliveRef.current = false;
    if (popupTimer.current) {
      window.clearTimeout(popupTimer.current);
      popupTimer.current = null;
    }
    setPopup(null);
    setDropsBoss(null);
    // Hard navigate so a jammed React tree cannot block leaving
    window.location.assign(member ? "/home" : "/admin");
  }

  const systemLogs = useMemo(
    () => (room?.chat ?? []).filter((c) => c.memberName === "系统").slice(-8),
    [room?.chat],
  );

  const bosses = useMemo(() => {
    const list = [...(room?.bosses ?? [])];
    const remainOf = (boss: Boss) => {
      if (!boss.nextSpawnAt) return null;
      return Math.max(
        0,
        Math.floor((new Date(boss.nextSpawnAt).getTime() - now) / 1000),
      );
    };
    list.sort((a, b) => {
      const ra = remainOf(a);
      const rb = remainOf(b);
      if (ra == null && rb == null) {
        return a.sortOrder - b.sortOrder || a.id - b.id;
      }
      if (ra == null) return 1;
      if (rb == null) return -1;
      if (ra !== rb) return ra - rb;
      return a.sortOrder - b.sortOrder || a.id - b.id;
    });
    return list;
  }, [room?.bosses, now]);

  return (
    <div className="app-shell">
      <div className="boss-frame">
        <div className="grid-bg" />

        <header className="relative z-10 mb-4 flex flex-wrap items-end justify-between gap-3 border-b border-[#3a3122] pb-3">
          <div>
            <p className="text-[11px] tracking-[0.18em] text-[#8d8372]">
              内部计时器 · 在线 {room?.onlineCount ?? 0} · {member?.name ?? "游客"}
            </p>
            <h1 className="mt-1 text-[22px] font-semibold tracking-wide text-[#f0d78c]">
              BOSS 下一次出现时间
            </h1>
          </div>
          <div className="relative z-20 flex flex-wrap gap-2">
            <button
              type="button"
              className="boss-tool"
              onClick={() => {
                unlockBossSpawnSound();
                setSoundOn((v) => !v);
              }}
              title={soundOn ? "关闭刷新音效" : "开启刷新音效"}
            >
              {soundOn ? "音效开" : "音效关"}
            </button>
            {!compact && <DanmakuToggle className="boss-tool" />}
            <button
              type="button"
              className="boss-tool"
              onClick={() => {
                resetBossSpawnSoundCache();
                void playLaiLaLaoDi();
              }}
              title="试听来啦老弟音效"
            >
              试听
            </button>
            {!compact && (
              <button
                type="button"
                className="boss-tool"
                onClick={() => {
                  window.location.assign("/boss/float");
                }}
              >
                悬浮窗
              </button>
            )}
            <button
              type="button"
              className="boss-tool"
              onClick={goHome}
            >
              返回导航
            </button>
          </div>
        </header>

        <p className="relative z-10 mb-3 text-sm leading-relaxed text-[#f6edd4]">
          {canMark
            ? "你是 BOSS 时间表管理员。击杀了就点「已击杀」，确定没刷新就点「未刷新」。未刷新不点的话，过一段时间会自动标成未刷新。不要乱点。"
            : "已击杀和未刷新只有 BOSS 时间表管理员能点。其他人看倒计时和掉落就行。倒计时结束后一直没人点，过一会儿会自动记成未刷新。"}
        </p>

        {error && (
          <p className="relative z-10 mb-2 text-sm text-[var(--accent-crimson)]">
            {error}
          </p>
        )}

        <section
          className="boss-grid relative z-10 pb-28"
          style={{
            display: "grid",
            width: "100%",
            gap: 10,
          }}
        >
          {!room && (
            <div className="boss-grid-span rounded-2xl border border-[var(--border-soft)] bg-[rgba(18,22,34,0.95)] px-4 py-10 text-center text-sm text-[var(--text-muted)]">
              加载中…
            </div>
          )}
          {room &&
            bosses.map((boss) => (
              <BossCard
                key={boss.id}
                boss={boss}
                canMark={canMark}
                onVote={vote}
                busy={busy || dropsLoading}
                onOpenDrops={openDrops}
                soundOn={soundOn}
                onSpawnReady={handleSpawnReady}
                now={now}
                voteNeed={room.voteNeed}
              />
            ))}
          {room && bosses.length === 0 && (
            <div className="boss-grid-span rounded-2xl border border-[var(--border-soft)] bg-[rgba(18,22,34,0.95)] px-4 py-10 text-center text-sm text-[var(--text-muted)]">
              暂无 BOSS，请管理员在后台添加
            </div>
          )}

          {systemLogs.length > 0 && (
            <div className="boss-grid-span rounded-2xl border border-[var(--border-soft)] bg-[rgba(18,22,34,0.95)] px-4 py-3">
              <p className="mb-2 text-xs text-[var(--text-muted)]">系统日志</p>
              <ul className="space-y-1 text-xs text-[var(--text-muted)]">
                {systemLogs.map((msg) => (
                  <li key={msg.id}>
                    <span className="text-[var(--accent-violet)]">系统</span>：
                    {msg.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <div className="fixed bottom-0 left-0 right-0 z-30 border-t border-[var(--border-soft)] bg-[rgba(10,12,20,0.92)] px-3 py-3 backdrop-blur">
          <div className="mx-auto flex w-full max-w-[960px] items-center gap-2">
            <form onSubmit={sendChat} className="flex min-w-0 flex-1 gap-2">
              <input
                className="field !py-2.5"
                placeholder="发送弹幕..."
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                disabled={!member}
              />
              <button
                type="submit"
                className="rounded-xl bg-[#3b82f6] px-4 py-2 text-sm font-semibold disabled:opacity-50"
                disabled={!member}
              >
                发送
              </button>
            </form>
          </div>
          {(room?.chat?.length ?? 0) > 0 && (
            <div className="mx-auto mt-2 max-h-20 w-full max-w-[960px] overflow-y-auto text-xs text-[var(--text-muted)]">
              {[...(room?.chat ?? [])]
                .filter((m) => m.memberName !== "系统")
                .slice(-5)
                .map((msg) => (
                  <p key={msg.id}>
                    <span className="text-[var(--text-primary)]">
                      {msg.memberName}
                    </span>
                    ：{msg.message}
                  </p>
                ))}
            </div>
          )}
        </div>

        {popup && (
          <div
            className={`pointer-events-none fixed left-1/2 top-[28%] z-50 w-[min(92vw,360px)] -translate-x-1/2 rounded-2xl border px-5 py-4 text-center text-sm shadow-xl ${
              popup.tone === "ok"
                ? "border-emerald-500/40 bg-[#14241c] text-emerald-200"
                : popup.tone === "fail"
                  ? "border-[rgba(226,61,74,0.45)] bg-[#2a1518] text-[#ffb4ba]"
                  : "border-[var(--border-soft)] bg-[#1a2030] text-[var(--text-primary)]"
            }`}
            role="status"
          >
            {popup.text}
          </div>
        )}

        <BossDropsLightbox
          open={Boolean(dropsBoss)}
          onClose={() => setDropsBoss(null)}
          name={dropsBoss?.name || ""}
          imageData={dropsBoss?.dropsImage || null}
          note={dropsBoss?.dropsNote}
        />
        {!compact && <TipDanmaku />}
      </div>
    </div>
  );
}
