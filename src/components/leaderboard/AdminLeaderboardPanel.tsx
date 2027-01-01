"use client";

import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { compressAuctionItemImage } from "@/lib/auction/itemImageClient";
import { useRouter } from "next/navigation";
import type {
  LeaderboardEntry,
  LeaderboardMissingMember,
  LeaderboardSpotCheckState,
  LeaderboardStats,
} from "@/lib/types";
import { LEADERBOARD_PROFESSIONS } from "@/lib/leaderboard/profession";
import {
  emptyProfessionThresholds,
  type ProfessionThresholds,
} from "@/lib/leaderboard/powerGate";

function formatPower(n: number) {
  return Math.round(n).toLocaleString("en-US");
}

function switchStyle(on: boolean): CSSProperties {
  return {
    position: "relative",
    flex: "none",
    width: 64,
    height: 36,
    border: 0,
    borderRadius: 999,
    background: on ? "#c4b5fd" : "#5c6478",
    cursor: "pointer",
    boxShadow: "inset 0 1px 3px rgba(0, 0, 0, 0.35)",
  };
}

function switchKnobStyle(on: boolean): CSSProperties {
  return {
    position: "absolute",
    top: 3,
    left: 3,
    width: 30,
    height: 30,
    borderRadius: 999,
    background: "#f5c518",
    boxShadow: "0 2px 6px rgba(0, 0, 0, 0.28)",
    transform: on ? "translateX(28px)" : "translateX(0)",
  };
}

const saveLinesStyle: CSSProperties = {
  display: "flex",
  width: "100%",
  minHeight: 48,
  alignItems: "center",
  justifyContent: "center",
  border: "1px solid #f8e2a8",
  borderRadius: 14,
  color: "#2a1c05",
  fontSize: "1rem",
  fontWeight: 800,
  cursor: "pointer",
  background: "linear-gradient(180deg, #ffe7a8, #e8a84a 58%, #c4892a)",
};

const ghostButtonStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: "fit-content",
  border: "1px solid rgba(240, 195, 90, 0.55)",
  background: "linear-gradient(180deg, #2c2618, #17140e)",
  color: "#fff6df",
  borderRadius: 12,
  padding: "8px 14px",
  minHeight: 40,
  fontSize: "0.875rem",
  fontWeight: 700,
  cursor: "pointer",
};

const dangerButtonStyle: CSSProperties = {
  ...ghostButtonStyle,
  border: "1px solid rgba(255, 90, 78, 0.7)",
  color: "#ff8d84",
};

const spotDrawButtonStyle: CSSProperties = {
  ...saveLinesStyle,
  width: "auto",
  minWidth: 148,
  padding: "0 18px",
};

const spotDoneButtonStyle: CSSProperties = {
  ...ghostButtonStyle,
  border: "1px solid #f8e2a8",
  background: "linear-gradient(180deg, #ffe7a8, #e8a84a 58%, #c4892a)",
  color: "#2a1c05",
};

function formatUpdatedAt(raw: string) {
  const iso = /T/.test(raw) ? raw : `${raw.replace(" ", "T")}Z`;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return raw || "-";
  return d.toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function AdminLeaderboardPanel({ adminName }: { adminName: string }) {
  const router = useRouter();
  const [filterEnabled, setFilterEnabled] = useState(false);
  const [uploadEnabled, setUploadEnabled] = useState(true);
  const [thresholds, setThresholds] = useState<ProfessionThresholds>(
    emptyProfessionThresholds(),
  );
  const [stats, setStats] = useState<LeaderboardStats | null>(null);
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [missing, setMissing] = useState<LeaderboardMissingMember[]>([]);
  const [spotCount, setSpotCount] = useState("3");
  const [spotMaxPower, setSpotMaxPower] = useState("");
  const [spotCheck, setSpotCheck] = useState<LeaderboardSpotCheckState | null>(
    null,
  );
  const [spotBusy, setSpotBusy] = useState(false);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [removingId, setRemovingId] = useState<number | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [examples, setExamples] = useState({ power: false, name: false });
  const [exampleStamp, setExampleStamp] = useState(1);
  const [exampleBusy, setExampleBusy] = useState<"power" | "name" | null>(null);
  const [viewer, setViewer] = useState<{
    name: string;
    power: number;
    loading: boolean;
    imageData: string | null;
    error: string | null;
  } | null>(null);

  const applyBoard = useCallback(
    (board: {
      entries?: LeaderboardEntry[];
      missing?: LeaderboardMissingMember[];
      stats?: LeaderboardStats;
      spotCheck?: LeaderboardSpotCheckState;
    } | null) => {
      if (!board) return;
      setEntries(board.entries ?? []);
      setMissing(board.missing ?? []);
      if (board.stats) setStats(board.stats);
      if (board.spotCheck) setSpotCheck(board.spotCheck);
    },
    [],
  );

  const load = useCallback(async () => {
    const res = await fetch("/api/leaderboard/settings");
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(typeof data.error === "string" ? data.error : "加载失败");
      return;
    }
    setFilterEnabled(Boolean(data.filterEnabled));
    setUploadEnabled(data.uploadEnabled !== false);
    setThresholds({
      ...emptyProfessionThresholds(),
      ...(data.professionThresholds ?? {}),
    });
    applyBoard(data.board ?? null);
    if (data.spotCheck) setSpotCheck(data.spotCheck);
  }, [applyBoard]);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timeout);
  }, [load]);

  const loadExamples = useCallback(async () => {
    const res = await fetch("/api/leaderboard/examples");
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return;
    setExamples({ power: Boolean(data.power), name: Boolean(data.name) });
    setExampleStamp((n) => n + 1);
  }, []);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      void loadExamples();
    }, 0);
    return () => window.clearTimeout(timeout);
  }, [loadExamples]);

  async function uploadExample(kind: "power" | "name", file: File | undefined) {
    if (!file) return;
    setExampleBusy(kind);
    setError("");
    setMessage("");
    try {
      const imageData = await compressAuctionItemImage(file);
      if (!imageData) {
        setError("这张示例图读不出来，请换一张");
        return;
      }
      const res = await fetch("/api/leaderboard/examples", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, imageData }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data.error === "string" ? data.error : "示例图保存失败");
        return;
      }
      setExamples({ power: Boolean(data.power), name: Boolean(data.name) });
      setExampleStamp((n) => n + 1);
      setMessage(kind === "power" ? "战力示例图已保存" : "名字示例图已保存");
    } catch {
      setError("示例图上传失败");
    } finally {
      setExampleBusy(null);
    }
  }

  async function saveSettings(next?: {
    filterEnabled?: boolean;
    uploadEnabled?: boolean;
  }) {
    const payload = {
      filterEnabled: next?.filterEnabled ?? filterEnabled,
      uploadEnabled: next?.uploadEnabled ?? uploadEnabled,
      professionThresholds: thresholds,
    };
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch("/api/leaderboard/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data.error === "string" ? data.error : "保存失败");
        return;
      }
      setFilterEnabled(Boolean(data.filterEnabled));
      setUploadEnabled(data.uploadEnabled !== false);
      setThresholds({
        ...emptyProfessionThresholds(),
        ...(data.professionThresholds ?? {}),
      });
      applyBoard(data.board ?? null);
      setMessage("排行榜设置已保存");
    } catch {
      setError("网络错误");
    } finally {
      setBusy(false);
    }
  }

  async function drawSpotCheck() {
    const count = Number(spotCount);
    setSpotBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch("/api/leaderboard/spot-check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "draw",
          count,
          maxPower: spotMaxPower.trim() === "" ? null : Number(spotMaxPower),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data.error === "string" ? data.error : "抽查失败");
        return;
      }
      applyBoard(data.board ?? null);
      const names = (data.spotCheck?.selected ?? [])
        .map((person: { memberName: string }) => person.memberName)
        .join("、");
      setMessage(names ? `本轮抽中：${names}` : "已抽出本轮抽查名单");
    } catch {
      setError("网络错误，抽查失败");
    } finally {
      setSpotBusy(false);
    }
  }

  async function completeSpotCheck(memberId: number, memberName: string) {
    setSpotBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch("/api/leaderboard/spot-check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "complete", memberId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data.error === "string" ? data.error : "标记失败");
        return;
      }
      applyBoard(data.board ?? null);
      setMessage(
        data.roundFinished
          ? "全体人员都已抽查完毕，通过日期已清除，可以开始下一轮"
          : `「${memberName}」已抽查完毕`,
      );
    } catch {
      setError("网络错误，标记失败");
    } finally {
      setSpotBusy(false);
    }
  }

  async function removeEntry(entry: LeaderboardEntry) {
    if (
      !window.confirm(
        `确认移除「${entry.memberName}」的排行榜记录（战力 ${formatPower(entry.combatPower)}）？移除后该成员可重新上传。`,
      )
    ) {
      return;
    }
    setRemovingId(entry.memberId);
    setError("");
    setMessage("");
    try {
      const res = await fetch(`/api/leaderboard?memberId=${entry.memberId}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data.error === "string" ? data.error : "移除失败");
        return;
      }
      applyBoard(data.board ?? null);
      setMessage(`已移除「${entry.memberName}」的上榜记录`);
      setViewer((cur) => (cur?.name === entry.memberName ? null : cur));
    } catch {
      setError("网络错误，移除失败");
    } finally {
      setRemovingId(null);
    }
  }

  async function openScreenshot(entry: LeaderboardEntry) {
    if (!entry.hasImage) return;
    setViewer({
      name: entry.memberName,
      power: entry.combatPower,
      loading: true,
      imageData: null,
      error: null,
    });
    try {
      const res = await fetch(
        `/api/leaderboard/image?memberId=${entry.memberId}`,
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setViewer({
          name: entry.memberName,
          power: entry.combatPower,
          loading: false,
          imageData: null,
          error: typeof data.error === "string" ? data.error : "加载截图失败",
        });
        return;
      }
      setViewer({
        name: entry.memberName,
        power: entry.combatPower,
        loading: false,
        imageData: data.imageData,
        error: null,
      });
    } catch {
      setViewer({
        name: entry.memberName,
        power: entry.combatPower,
        loading: false,
        imageData: null,
        error: "网络错误",
      });
    }
  }

  const keyword = filter.trim();
  const visible = keyword
    ? entries.filter((entry) => entry.memberName.includes(keyword))
    : entries;

  return (
    <div className="app-shell">
      <div className="app-frame" style={{ width: "min(100%, 840px)" }}>
        <header className="mb-6 flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-sm text-[var(--text-muted)]">后台管理</p>
            <h1 className="mt-1 text-2xl font-bold">排行榜设置</h1>
            <p className="mt-1 text-sm text-[var(--text-muted)]">
              管理员：{adminName}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-ghost text-sm"
              style={ghostButtonStyle}
              onClick={() => router.push("/admin")}
            >
              返回后台
            </button>
            <button
              type="button"
              className="btn-ghost text-sm"
              style={ghostButtonStyle}
              onClick={() => router.push("/leaderboard")}
            >
              查看排行榜
            </button>
          </div>
        </header>

        {message && <p className="mb-3 text-sm text-emerald-400">{message}</p>}
        {error && (
          <p className="mb-3 text-sm text-[var(--accent-crimson)]">{error}</p>
        )}

        <section className="rounded-2xl border border-[var(--border-soft)] bg-[rgba(18,22,34,0.95)] p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#fff6df]">
                是否开启战力上传
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
                关闭后，成员点上传会看到禁止提示。拍卖前关掉，避免分红统计后再改战力。
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={uploadEnabled}
              aria-label="是否开启战力上传"
              className={`lb-switch ${uploadEnabled ? "is-on" : ""}`}
              style={switchStyle(uploadEnabled)}
              disabled={busy}
              onClick={() => {
                const next = !uploadEnabled;
                setUploadEnabled(next);
                void saveSettings({ uploadEnabled: next });
              }}
            >
              <span className="lb-switch-knob" style={switchKnobStyle(uploadEnabled)} />
            </button>
          </div>
          <p className="mt-3 text-sm font-medium text-[var(--accent-gold)]">
            {uploadEnabled ? "当前允许上传战力" : "当前禁止上传战力"}
          </p>
        </section>

        <section className="mt-4 rounded-2xl border border-[var(--border-soft)] bg-[rgba(18,22,34,0.95)] p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#fff6df]">
                是否开启战力筛选
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
                开启后，达到本职业合格线的人可以分红。低于合格线、以及没上传战力的人，排行榜红框标出，拍卖结束不分红。
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={filterEnabled}
              aria-label="是否开启战力筛选"
              className={`lb-switch ${filterEnabled ? "is-on" : ""}`}
              style={switchStyle(filterEnabled)}
              disabled={busy}
              onClick={() => {
                const next = !filterEnabled;
                setFilterEnabled(next);
                void saveSettings({ filterEnabled: next });
              }}
            >
              <span className="lb-switch-knob" style={switchKnobStyle(filterEnabled)} />
            </button>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {LEADERBOARD_PROFESSIONS.map((profession) => (
              <label key={profession} className="block space-y-1.5">
                <span className="text-xs text-[var(--text-muted)]">
                  {profession}合格线
                </span>
                <input
                  className="field"
                  type="number"
                  min={1}
                  max={999999}
                  inputMode="numeric"
                  placeholder="填写战力"
                  value={thresholds[profession] ?? ""}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setThresholds((prev) => ({
                      ...prev,
                      [profession]: raw === "" ? null : Number(raw),
                    }));
                  }}
                />
              </label>
            ))}
          </div>
          <button
            type="button"
            className="lb-save-lines mt-4"
            style={saveLinesStyle}
            disabled={busy}
            onClick={() => void saveSettings()}
          >
            {busy ? "保存中…" : "保存职业合格线"}
          </button>
          <p className="mt-3 text-xs text-[var(--text-muted)]">
            {filterEnabled
              ? "战力筛选已开启。合格线及以上可以分红。"
              : "战力筛选已关闭。保存合格线后，再打开筛选才会生效。"}
            {stats ? ` 当前上榜 ${stats.count} 人` : ""}
            {missing.length > 0 ? `，未上传 ${missing.length} 人` : ""}
          </p>
        </section>

        <section className="mt-4 rounded-2xl border border-[var(--border-soft)] bg-[rgba(18,22,34,0.95)] p-4">
          <h2 className="text-base font-semibold text-[#fff6df]">战力抽查</h2>
          <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
            填写每次抽几个人。战力上限可以空着，空着就从全部上榜的人里抽；填了就只抽战力在这个数及以下的人。点战力抽查后，排行榜上这些人的框会变亮，并显示随机战力抽查选中。查完后点抽查完毕，本轮不会再抽到他们。这一范围里的人都查完后，通过日期会清掉，再开始下一轮。
          </p>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <label className="block space-y-1.5">
              <span className="text-xs text-[var(--text-muted)]">每次抽查人数</span>
              <input
                className="field !w-28"
                type="number"
                min={1}
                max={200}
                inputMode="numeric"
                value={spotCount}
                onChange={(e) => setSpotCount(e.target.value)}
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs text-[var(--text-muted)]">只抽查战力及以下</span>
              <input
                className="field !w-36"
                type="number"
                min={1}
                inputMode="numeric"
                placeholder="不填则全部"
                value={spotMaxPower}
                onChange={(e) => setSpotMaxPower(e.target.value)}
              />
            </label>
            <button
              type="button"
              className="lb-save-lines"
              style={spotDrawButtonStyle}
              disabled={spotBusy || busy}
              onClick={() => void drawSpotCheck()}
            >
              {spotBusy ? "处理中…" : "战力抽查"}
            </button>
          </div>
          <p className="mt-3 text-xs text-[var(--text-muted)]">
            {spotCheck
              ? `本轮已通过 ${spotCheck.passedCount} / ${spotCheck.total} 人，还剩 ${spotCheck.remainingCount} 人未抽到`
              : "还没有开始本轮抽查"}
          </p>
          {spotCheck && spotCheck.selected.length > 0 && (
            <ul className="mt-3 grid gap-2">
              {spotCheck.selected.map((person) => (
                <li
                  key={person.memberId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#ffe7a8] bg-[rgba(72,56,18,0.72)] px-3 py-2"
                  style={{
                    border: "1px solid #ffe7a8",
                    background: "rgba(72, 56, 18, 0.72)",
                    borderRadius: 12,
                    padding: "8px 12px",
                  }}
                >
                  <div>
                    <p className="text-sm font-semibold text-[#fff6df]">
                      #{person.rank} {person.memberName}
                    </p>
                    <p className="text-xs text-[#ffe7a8]">
                      随机战力抽查选中 · 战力 {formatPower(person.combatPower)}
                    </p>
                  </div>
                  <button
                    type="button"
                    style={spotDoneButtonStyle}
                    disabled={spotBusy}
                    onClick={() =>
                      void completeSpotCheck(person.memberId, person.memberName)
                    }
                  >
                    抽查完毕
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="mt-4 rounded-2xl border border-[var(--border-soft)] bg-[rgba(18,22,34,0.95)] p-4">
          <h2 className="text-sm font-medium text-[var(--text-muted)]">
            上榜识别示例图
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
            成员上传战力截图时，会按步骤看到这两张图。请各传一张已经框好的示例：一张框战斗力，一张框角色名。
          </p>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            {(
              [
                ["power", "战力示例图", examples.power],
                ["name", "名字示例图", examples.name],
              ] as const
            ).map(([kind, label, ready]) => (
              <div
                key={kind}
                className="rounded-xl border border-[var(--border-soft)] bg-[#0f1320] p-3"
              >
                <p className="text-sm font-medium">{label}</p>
                {ready ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={`/api/leaderboard/examples?kind=${kind}&t=${exampleStamp}`}
                    alt={label}
                    className="mt-2 max-h-48 w-full rounded-lg border border-[var(--border-soft)] bg-black object-contain"
                  />
                ) : (
                  <p className="mt-2 text-xs text-[var(--text-muted)]">还没有上传</p>
                )}
                <label className="btn-ghost mt-3 inline-flex cursor-pointer text-sm" style={ghostButtonStyle}>
                  {exampleBusy === kind ? "保存中…" : ready ? "更换这张图" : "上传这张图"}
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    disabled={exampleBusy != null}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      void uploadExample(kind, file);
                    }}
                  />
                </label>
              </div>
            ))}
          </div>
        </section>

        <section className="mt-4 overflow-hidden rounded-2xl border border-[var(--border-soft)] bg-[rgba(18,22,34,0.95)]">
          <div className="flex flex-col gap-3 border-b border-[var(--border-soft)] px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-sm font-medium text-[var(--text-muted)]">
                已上榜记录
              </h2>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                传错战力或点错角色名时，可在这里去掉该成员记录，对方再重新上传。
                {stats ? ` 当前 ${stats.count} 人` : ""}
              </p>
            </div>
            <input
              className="field sm:max-w-[200px]"
              placeholder="按名字筛选"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </div>
          {entries.length === 0 ? (
            <p className="px-4 py-8 text-sm text-[var(--text-muted)]">
              暂无上榜记录
            </p>
          ) : visible.length === 0 ? (
            <p className="px-4 py-8 text-sm text-[var(--text-muted)]">
              没有匹配「{keyword}」的上榜成员
            </p>
          ) : (
            <ul className="divide-y divide-[var(--border-soft)]">
              {visible.map((entry) => (
                <li
                  key={entry.id}
                  className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="font-medium">
                      <span className="mr-2 text-xs text-[var(--text-muted)]">
                        #{entry.rank}
                      </span>
                      <span
                        className={
                          entry.belowThreshold
                            ? "text-[var(--accent-crimson)]"
                            : ""
                        }
                      >
                        {entry.memberName}
                      </span>
                    </p>
                    <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                      战力 {formatPower(entry.combatPower)}
                      {entry.profession ? ` · ${entry.profession}` : ""}
                      {" · "}
                      {formatUpdatedAt(entry.updatedAt)}
                      {entry.belowThreshold ? " · 战力不合格" : ""}
                      {!entry.hasImage ? " · 无截图" : ""}
                      {entry.spotCheckSelected ? " · 随机战力抽查选中" : ""}
                      {entry.spotCheckPassedOn
                        ? ` · 随机抽查通过 ${entry.spotCheckPassedOn}`
                        : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      className="btn-ghost text-sm"
                      style={ghostButtonStyle}
                      disabled={!entry.hasImage}
                      title={
                        entry.hasImage ? "查看上传截图" : "该成员暂无上传截图"
                      }
                      onClick={() => void openScreenshot(entry)}
                    >
                      查看截图
                    </button>
                    <button
                      type="button"
                      className="btn-ghost text-sm text-[var(--accent-crimson)]"
                      style={dangerButtonStyle}
                      disabled={removingId === entry.memberId}
                      onClick={() => void removeEntry(entry)}
                    >
                      {removingId === entry.memberId ? "移除中…" : "移除记录"}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {viewer && (
        <div
          className="overlay"
          role="presentation"
          onClick={() => setViewer(null)}
        >
          <div
            className="modal-panel w-full max-w-lg rounded-2xl border border-[var(--border-soft)] bg-[#151925] p-4 shadow-[var(--shadow-glow)]"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label={`${viewer.name} 的战力截图`}
          >
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-semibold">{viewer.name}</h3>
                <p className="mt-1 text-sm text-[var(--accent-gold)]">
                  战斗力 {formatPower(viewer.power)}
                </p>
              </div>
              <button
                type="button"
                className="btn-ghost text-sm"
                style={ghostButtonStyle}
                onClick={() => setViewer(null)}
              >
                关闭
              </button>
            </div>
            {viewer.loading && (
              <p className="py-10 text-center text-sm text-[var(--text-muted)]">
                加载截图中…
              </p>
            )}
            {viewer.error && (
              <p className="py-6 text-center text-sm text-[var(--accent-crimson)]">
                {viewer.error}
              </p>
            )}
            {viewer.imageData && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={viewer.imageData}
                alt={`${viewer.name} 上传的战力截图`}
                className="max-h-[70vh] w-full rounded-xl bg-black object-contain"
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
