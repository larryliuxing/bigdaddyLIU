"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import type {
  LeaderboardEntry,
  LeaderboardMissingMember,
  LeaderboardStats,
  SessionUser,
} from "@/lib/types";
import { LEADERBOARD_UPLOAD_CLOSED_MESSAGE } from "@/lib/leaderboard/powerGate";
import { compressAuctionItemImage } from "@/lib/auction/itemImageClient";
import { extractDetectedName } from "@/lib/leaderboard/parse";
import { LEADERBOARD_PROFESSIONS } from "@/lib/leaderboard/profession";
import type { RatioRect } from "@/lib/leaderboard/regions";
import {
  prewarmLeaderboardOcr,
  recognizeNameInRect,
  recognizePowerInRect,
} from "@/lib/leaderboard/recognize";

function formatPower(n: number) {
  return Math.round(n).toLocaleString("en-US");
}

const ctaRowStyle: CSSProperties = {
  display: "grid",
  gap: 10,
  marginTop: 22,
};

const helpUploadButtonStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  width: "100%",
  minHeight: 52,
  marginTop: 0,
  borderRadius: 999,
  padding: "14px 18px",
  fontSize: "1.05rem",
  fontWeight: 800,
  letterSpacing: "0.08em",
  cursor: "pointer",
  color: "#fff6df",
  border: "1px solid #f0c35a",
  background:
    "linear-gradient(180deg, rgba(255, 244, 210, 0.34) 0%, rgba(255, 244, 210, 0) 48%), linear-gradient(180deg, #9a7024 0%, #6a4c16 46%, #3f2d0e 100%)",
  boxShadow:
    "inset 0 1px 0 rgba(255, 244, 210, 0.5), inset 0 -2px 0 rgba(0, 0, 0, 0.28), 0 10px 22px rgba(0, 0, 0, 0.34), 0 0 22px rgba(232, 168, 74, 0.28)",
  textShadow: "0 1px 0 rgba(0, 0, 0, 0.35)",
};

const switchMemberButtonStyle: CSSProperties = {
  flex: "none",
  minHeight: 36,
  borderRadius: 999,
  padding: "8px 14px",
  border: "1px solid #f0c35a",
  background: "linear-gradient(180deg, #8a6420, #4a3510)",
  color: "#fff6df",
  fontSize: "0.875rem",
  fontWeight: 700,
  cursor: "pointer",
  boxShadow: "inset 0 1px 0 rgba(255, 244, 210, 0.35)",
};

const zoomOpenButtonStyle: CSSProperties = {
  ...helpUploadButtonStyle,
  marginTop: 12,
};

const clearImageButtonStyle: CSSProperties = {
  minHeight: 40,
  borderRadius: 12,
  border: "1px solid #f0c35a",
  padding: "8px 14px",
  color: "#fff6df",
  fontSize: "0.9rem",
  fontWeight: 800,
  cursor: "pointer",
  background: "linear-gradient(180deg, #8a6420, #4a3510)",
  boxShadow: "inset 0 1px 0 rgba(255, 244, 210, 0.35)",
};

const cardListStyle: CSSProperties = {
  display: "grid",
  gap: 10,
  padding: 12,
};

function rankCardStyle(fail: boolean, me: boolean, selected = false): CSSProperties {
  if (selected) {
    return {
      display: "flex",
      alignItems: "center",
      gap: 12,
      padding: "12px 14px",
      borderRadius: 16,
      border: "1px solid #ffe7a8",
      background:
        "linear-gradient(180deg, rgba(112, 86, 28, 0.98), rgba(42, 32, 12, 0.98))",
      boxShadow:
        "0 0 0 2px rgba(255, 231, 168, 0.9), 0 0 24px rgba(255, 214, 110, 0.55)",
    };
  }
  return {
    display: "flex",
    alignItems: "center",
    gap: 12,
    padding: "12px 14px",
    borderRadius: 16,
    border: fail
      ? "1px solid #ff5a4e"
      : me
        ? "1px solid rgba(232, 168, 74, 0.7)"
        : "1px solid rgba(232, 168, 74, 0.28)",
    background: fail
      ? "linear-gradient(180deg, rgba(92, 28, 32, 0.95), rgba(36, 14, 18, 0.98))"
      : "linear-gradient(180deg, rgba(42, 50, 74, 0.92), rgba(16, 20, 32, 0.96))",
    boxShadow: fail
      ? "0 0 0 1px rgba(255, 90, 78, 0.35)"
      : "inset 0 1px 0 rgba(255, 255, 255, 0.04)",
  };
}

function spotCheckNote(entry: LeaderboardEntry, compact = false) {
  if (entry.spotCheckSelected) {
    return (
      <p className="mt-1 text-[11px] font-extrabold tracking-wide text-[#ffe7a8]">
        随机战力抽查选中
      </p>
    );
  }
  if (entry.spotCheckPassedOn) {
    return (
      <p className="mt-1 text-[10px] font-medium leading-4 text-[#d8c48a]">
        随机抽查通过
        <span className={compact ? "mt-0.5 block" : ""}>
          {compact ? entry.spotCheckPassedOn : ` · ${entry.spotCheckPassedOn}`}
        </span>
      </p>
    );
  }
  return null;
}

const blockCloseStyle: CSSProperties = {
  width: "min(100%, 280px)",
  minHeight: 52,
  border: "1px solid #f8e2a8",
  borderRadius: 999,
  color: "#2a1c05",
  fontSize: "1.1rem",
  fontWeight: 800,
  cursor: "pointer",
  background: "linear-gradient(180deg, #ffe7a8, #e8a84a 58%, #c4892a)",
};

const primaryCtaStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  width: "100%",
  minHeight: 52,
  border: "none",
  borderRadius: 999,
  padding: "14px 18px",
  color: "#2a1c05",
  fontSize: "1.05rem",
  fontWeight: 800,
  letterSpacing: "0.08em",
  cursor: "pointer",
  background: "linear-gradient(90deg, #f6e27a, #e8a84a 55%, #f0c35a)",
  boxShadow: "0 0 28px rgba(232, 168, 74, 0.35)",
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

const submitButtonStyle: CSSProperties = {
  minHeight: 40,
  border: "1px solid #f8e2a8",
  borderRadius: 12,
  padding: "8px 16px",
  background: "linear-gradient(180deg, #ffe7a8, #e8a84a 58%, #c4892a)",
  color: "#2a1c05",
  fontSize: "0.875rem",
  fontWeight: 800,
  cursor: "pointer",
};

const boardStyle: CSSProperties = {
  marginTop: 22,
  borderRadius: 18,
  border: "1px solid rgba(232, 168, 74, 0.22)",
  background: "rgba(18, 22, 34, 0.96)",
  overflow: "hidden",
};

const boardHeadStyle: CSSProperties = {
  padding: "14px 16px 10px",
  borderBottom: "1px solid rgba(255, 255, 255, 0.08)",
};

const lineChipStyle: CSSProperties = {
  borderRadius: 999,
  border: "1px solid rgba(232, 168, 74, 0.35)",
  padding: "2px 8px",
  color: "#f6edd4",
  fontSize: 11,
};

function zoomToolStyle(on: boolean): CSSProperties {
  return {
    minHeight: 36,
    height: 36,
    borderRadius: 10,
    border: on ? "1px solid #f8e2a8" : "1px solid rgba(240, 195, 90, 0.7)",
    background: on
      ? "linear-gradient(180deg, #ffe7a8, #e8a84a 58%, #c4892a)"
      : "rgba(42, 36, 22, 0.94)",
    color: on ? "#2a1c05" : "#f6edd4",
    fontSize: 14,
    fontWeight: 700,
    padding: "0 12px",
    cursor: "pointer",
    whiteSpace: "nowrap",
  };
}

const zoomCloseStyle: CSSProperties = {
  minHeight: 36,
  height: 36,
  borderRadius: 10,
  border: "1px solid #f8e2a8",
  color: "#2a1c05",
  fontSize: 14,
  fontWeight: 800,
  padding: "0 14px",
  cursor: "pointer",
  background: "linear-gradient(180deg, #ffe7a8 0%, #f0c15a 42%, #d4922e 100%)",
  boxShadow: "inset 0 1px 0 rgba(255, 255, 255, 0.72)",
};

const zoomOverlayStyle: CSSProperties = {
  position: "fixed",
  inset: 0,
  zIndex: 60,
  background: "rgba(5, 7, 12, 0.96)",
};

const zoomToolsStyle: CSSProperties = {
  position: "absolute",
  left: 10,
  right: 10,
  bottom: 12,
  zIndex: 2,
  display: "flex",
  flexWrap: "wrap",
  justifyContent: "center",
  gap: 8,
  padding: 8,
  borderRadius: 14,
  background: "rgba(8, 10, 16, 0.78)",
  boxShadow: "0 8px 20px rgba(0, 0, 0, 0.35)",
};

const zoomCaptionStyle: CSSProperties = {
  position: "absolute",
  top: 10,
  left: 10,
  right: 10,
  zIndex: 2,
  margin: 0,
  textAlign: "center",
  color: "#fff6df",
  fontSize: 15,
  fontWeight: 800,
  textShadow: "0 1px 8px rgba(0, 0, 0, 0.8)",
  pointerEvents: "none",
};

const podiumStyle: CSSProperties = {
  display: "flex",
  alignItems: "flex-end",
  justifyContent: "center",
  gap: 10,
  marginTop: 22,
  minHeight: 220,
};

function podiumSlotStyle(): CSSProperties {
  return {
    flex: 1,
    maxWidth: 140,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    textAlign: "center",
  };
}

function podiumCardStyle(
  rank: 1 | 2 | 3,
  fail: boolean,
  selected = false,
): CSSProperties {
  if (selected) {
    return {
      width: "100%",
      minHeight: rank === 1 ? 168 : rank === 2 ? 140 : 124,
      borderRadius: "16px 16px 8px 8px",
      background:
        "linear-gradient(180deg, rgba(112, 86, 28, 0.98), rgba(42, 32, 12, 0.98))",
      border: "1px solid #ffe7a8",
      padding: "12px 8px 14px",
      position: "relative",
      boxShadow:
        "0 0 0 2px rgba(255, 231, 168, 0.9), 0 0 24px rgba(255, 214, 110, 0.55)",
    };
  }
  return {
    width: "100%",
    minHeight: rank === 1 ? 168 : rank === 2 ? 140 : 124,
    borderRadius: "16px 16px 8px 8px",
    background: fail
      ? "linear-gradient(180deg, rgba(92, 28, 32, 0.95), rgba(36, 14, 18, 0.98))"
      : "linear-gradient(180deg, rgba(40, 48, 72, 0.95), rgba(18, 22, 34, 0.98))",
    border: fail
      ? "1px solid #ff5a4e"
      : rank === 1
        ? "1px solid rgba(232, 168, 74, 0.45)"
        : "1px solid rgba(255, 255, 255, 0.08)",
    padding: "12px 8px 14px",
    position: "relative",
    boxShadow: fail
      ? "0 0 0 1px rgba(255, 90, 78, 0.35)"
      : rank === 1
        ? "0 8px 28px rgba(232, 168, 74, 0.12)"
        : "none",
  };
}

const blockOverlayStyle: CSSProperties = {
  position: "fixed",
  inset: 0,
  zIndex: 70,
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  gap: 18,
  padding: 24,
  background: "rgba(5, 7, 12, 0.88)",
};

function rankBadgeStyle(rank: number): CSSProperties {
  const palette =
    rank === 1
      ? { background: "linear-gradient(145deg, #f5d78e, #c9972e)", color: "#2a1c05" }
      : rank === 2
        ? { background: "linear-gradient(145deg, #e5e7eb, #9ca3af)", color: "#1f2937" }
        : rank === 3
          ? { background: "linear-gradient(145deg, #f0b089, #b86a3a)", color: "#2a1408" }
          : { background: "transparent", color: "#9aa3b5" };
  return {
    width: 28,
    height: 28,
    borderRadius: 999,
    display: "grid",
    placeItems: "center",
    fontSize: "0.85rem",
    fontWeight: 700,
    margin: rank <= 3 ? "0 auto 8px" : 0,
    flex: "none",
    ...palette,
  };
}

function clientToImageRatio(
  img: HTMLImageElement,
  clientX: number,
  clientY: number,
) {
  const rect = img.getBoundingClientRect();
  const nw = img.naturalWidth || 1;
  const nh = img.naturalHeight || 1;
  const scale = Math.min(rect.width / nw, rect.height / nh);
  const dispW = nw * scale;
  const dispH = nh * scale;
  const offsetX = (rect.width - dispW) / 2;
  const offsetY = (rect.height - dispH) / 2;
  const x = (clientX - rect.left - offsetX) / dispW;
  const y = (clientY - rect.top - offsetY) / dispH;
  if (x < 0 || y < 0 || x > 1 || y > 1) return null;
  return { x, y };
}

function rectFromPoints(
  a: { x: number; y: number },
  b: { x: number; y: number },
): RatioRect {
  const x = Math.max(0, Math.min(a.x, b.x));
  const y = Math.max(0, Math.min(a.y, b.y));
  const x2 = Math.min(1, Math.max(a.x, b.x));
  const y2 = Math.min(1, Math.max(a.y, b.y));
  return { x, y, w: x2 - x, h: y2 - y };
}

function boxStyle(img: HTMLImageElement, rect: RatioRect) {
  const nw = img.naturalWidth || 1;
  const nh = img.naturalHeight || 1;
  const scale = Math.min(img.clientWidth / nw, img.clientHeight / nh);
  const dispW = nw * scale;
  const dispH = nh * scale;
  const ox = (img.clientWidth - dispW) / 2;
  const oy = (img.clientHeight - dispH) / 2;
  return {
    left: ox + rect.x * dispW,
    top: oy + rect.y * dispH,
    width: Math.max(2, rect.w * dispW),
    height: Math.max(2, rect.h * dispH),
  };
}

function RankCircle({ rank }: { rank: number }) {
  if (rank === 1) return <span className="lb-rank-badge lb-rank-1" style={rankBadgeStyle(1)}>1</span>;
  if (rank === 2) return <span className="lb-rank-badge lb-rank-2" style={rankBadgeStyle(2)}>2</span>;
  if (rank === 3) return <span className="lb-rank-badge lb-rank-3" style={rankBadgeStyle(3)}>3</span>;
  return <span className="lb-rank-n" style={rankBadgeStyle(rank)}>{rank}</span>;
}

function NameButton({
  entry,
  onOpen,
}: {
  entry: LeaderboardEntry;
  onOpen: (entry: LeaderboardEntry) => void;
}) {
  return (
    <button
      type="button"
      className={`lb-name-link ${entry.belowThreshold ? "danger" : ""}`}
      disabled={!entry.hasImage}
      title={
        entry.hasImage ? "点击查看上传截图" : "该成员暂无上传截图"
      }
      onClick={() => {
        if (entry.hasImage) onOpen(entry);
      }}
    >
      {entry.memberName}
    </button>
  );
}

function ProfessionTag({ profession }: { profession: string | null }) {
  if (!profession) return null;
  return (
    <span className="rounded-full border border-[var(--border-soft)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)]">
      {profession}
    </span>
  );
}

export function LeaderboardPanel({
  member,
}: {
  member: Extract<SessionUser, { type: "member" }> | null;
}) {
  const router = useRouter();
  const pasteRef = useRef<HTMLDivElement>(null);
  const shotRef = useRef<HTMLImageElement>(null);
  const zoomShotRef = useRef<HTMLImageElement>(null);
  const zoomStageRef = useRef<HTMLDivElement>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const sourceFileRef = useRef<File | null>(null);
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [stats, setStats] = useState<LeaderboardStats>({
    count: 0,
    average: 0,
    threshold: 0,
    thresholdRatio: 0,
    filterEnabled: false,
    uploadEnabled: true,
    professionThresholds: {},
  });
  const [missing, setMissing] = useState<LeaderboardMissingMember[]>([]);
  const [uploadClosedOpen, setUploadClosedOpen] = useState(false);
  const [showUpload, setShowUpload] = useState(false);
  const [helpUpload, setHelpUpload] = useState(false);
  const [helpTarget, setHelpTarget] = useState<{
    id: number;
    name: string;
  } | null>(null);
  const [roster, setRoster] = useState<Array<{ id: number; name: string }>>(
    [],
  );
  const [rosterQuery, setRosterQuery] = useState("");
  const [imageData, setImageData] = useState<string | null>(null);
  const [imageSource, setImageSource] = useState<File | string | null>(null);
  const [ocrNameText, setOcrNameText] = useState("");
  const [namePreview, setNamePreview] = useState<string | null>(null);
  const [powerRect, setPowerRect] = useState<RatioRect | null>(null);
  const [nameRect, setNameRect] = useState<RatioRect | null>(null);
  const [draftRect, setDraftRect] = useState<RatioRect | null>(null);
  const [clickStep, setClickStep] = useState<"power" | "name">("power");
  const [powerTop, setPowerTop] = useState<number | null>(null);
  const [combatPower, setCombatPower] = useState<number | null>(null);
  const [profession, setProfession] = useState<string | null>(null);
  const [exampleStamp, setExampleStamp] = useState(0);
  const [examples, setExamples] = useState({ power: false, name: false });
  const [exampleViewer, setExampleViewer] = useState<{
    src: string;
    alt: string;
  } | null>(null);
  const [ocrPowerTopText, setOcrPowerTopText] = useState("");
  const [ocrText, setOcrText] = useState("");
  const [powerPreview, setPowerPreview] = useState<string | null>(null);
  const [previewNameOk, setPreviewNameOk] = useState<boolean | null>(null);
  const [powersOk, setPowersOk] = useState<boolean | null>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [recognizing, setRecognizing] = useState(false);
  const [shotZoom, setShotZoom] = useState(false);
  const [shotZoomLevel, setShotZoomLevel] = useState(1);
  const [shotPanMode, setShotPanMode] = useState(true);
  const [shotFitWidth, setShotFitWidth] = useState(320);
  const [shotLayout, setShotLayout] = useState(0);
  const [viewer, setViewer] = useState<{
    name: string;
    power: number;
    loading: boolean;
    imageData: string | null;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      const res = await fetch("/api/leaderboard");
      const data = await res.json();
      if (!alive || !res.ok) return;
      setEntries(data.entries || []);
      setMissing(data.missing || []);
      setStats(data.stats);
    };
    const timeout = window.setTimeout(() => {
      void load();
    }, 0);
    const timer = window.setInterval(() => {
      void load();
    }, 8000);
    return () => {
      alive = false;
      window.clearTimeout(timeout);
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (showUpload) prewarmLeaderboardOcr();
  }, [showUpload]);

  useEffect(() => {
    if (!showUpload) return;
    let alive = true;
    void fetch("/api/leaderboard/examples")
      .then((res) => res.json())
      .then((data: { power?: boolean; name?: boolean }) => {
        if (!alive) return;
        setExamples({ power: Boolean(data.power), name: Boolean(data.name) });
        setExampleStamp(Date.now());
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [showUpload]);

  useEffect(() => {
    if (!showUpload || !helpUpload) return;
    let alive = true;
    void fetch("/api/members")
      .then((res) => res.json())
      .then((data: { members?: Array<{ id: number; name: string }> }) => {
        if (!alive) return;
        setRoster(
          (data.members || []).filter((item) => item.id !== member?.id),
        );
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [showUpload, helpUpload, member?.id]);

  useEffect(() => {
    if (!shotZoom) return;
    const stage = zoomStageRef.current;
    const update = () => {
      const width = stage?.clientWidth ?? 320;
      setShotFitWidth(Math.max(240, width));
      setShotLayout((n) => n + 1);
    };
    update();
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("resize", update);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("resize", update);
    };
  }, [shotZoom]);

  const uploadName = helpUpload ? (helpTarget?.name ?? "") : (member?.name ?? "");
  const uploadReady = Boolean(member) && (!helpUpload || Boolean(helpTarget));
  const rosterNeedle = rosterQuery.trim();
  const visibleRoster = rosterNeedle
    ? roster.filter((item) => item.name.includes(rosterNeedle))
    : roster;

  function clearUploadedImage() {
    resetPowerState();
    resetNameState();
    setImageData(null);
    setImageSource(null);
    sourceFileRef.current = null;
    setDraftRect(null);
    setShotZoom(false);
    setError("");
    setStatus("图片已清除，请重新上传截图");
  }

  function resetUploadDraft() {
    resetPowerState();
    resetNameState();
    setImageData(null);
    setImageSource(null);
    sourceFileRef.current = null;
    setProfession(null);
    setStatus("");
    setError("");
    setDraftRect(null);
    setShotZoom(false);
  }

  function openShotZoom() {
    setShotZoom(true);
    setShotZoomLevel(1);
    setShotPanMode(true);
    setShotLayout((n) => n + 1);
  }

  function openUpload(help: boolean) {
    if (!stats.uploadEnabled) {
      setUploadClosedOpen(true);
      return;
    }
    if (showUpload && helpUpload === help) {
      setShowUpload(false);
      return;
    }
    resetUploadDraft();
    setHelpUpload(help);
    setHelpTarget(null);
    setRosterQuery("");
    setShowUpload(true);
  }

  function resetNameState() {
    setOcrNameText("");
    setNamePreview(null);
    setNameRect(null);
    setPreviewNameOk(null);
  }

  function resetPowerState() {
    setPowerTop(null);
    setCombatPower(null);
    setPowersOk(null);
    setOcrPowerTopText("");
    setOcrText("");
    setPowerPreview(null);
    setPowerRect(null);
    setClickStep("power");
  }

  async function handleImage(file: File) {
    setError("");
    setMessage("");
    resetPowerState();
    resetNameState();
    setStatus("正在压缩截图…");
    // Phone photos and desktop clipboard PNGs are multi-megabyte. The page
    // shows a small JPEG so the tab stays light. The original file is kept
    // only so the name box can be cut from sharp pixels; that crop is the
    // only piece sent for recognition.
    const compressed = await compressAuctionItemImage(file);
    if (!compressed) {
      setStatus("");
      setError("这张图太大或读不出来，请换一张截图");
      return;
    }
    sourceFileRef.current = file;
    setImageData(compressed);
    setImageSource(compressed);
    setStatus("请只框战斗力数字，不要带上称号和其他字符（4–6 位）");
  }

  function onBoxPointerDown(e: React.PointerEvent<HTMLImageElement>) {
    if (!member || !uploadReady || !imageSource || !imageData || recognizing) return;
    if (shotZoom && shotPanMode) return;
    const start = clientToImageRatio(e.currentTarget, e.clientX, e.clientY);
    if (!start) return;
    dragStartRef.current = start;
    setDraftRect({ x: start.x, y: start.y, w: 0, h: 0 });
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Pointer capture is optional; the drag still ends on pointerup.
    }
  }

  function onBoxPointerMove(e: React.PointerEvent<HTMLImageElement>) {
    const start = dragStartRef.current;
    if (!start) return;
    const end = clientToImageRatio(e.currentTarget, e.clientX, e.clientY);
    if (!end) return;
    setDraftRect(rectFromPoints(start, end));
  }

  async function onBoxPointerUp(e: React.PointerEvent<HTMLImageElement>) {
    const start = dragStartRef.current;
    dragStartRef.current = null;
    if (!start || !member || !uploadReady || !imageSource || !imageData) {
      setDraftRect(null);
      return;
    }
    const end =
      clientToImageRatio(e.currentTarget, e.clientX, e.clientY) ?? start;
    const box = rectFromPoints(start, end);
    setDraftRect(null);
    if (box.w < 0.012 || box.h < 0.008) {
      setStatus("请按住拖出一个框，套住要识别的文字");
      return;
    }

    const step = clickStep === "power" || !powersOk ? "power" : "name";
    setRecognizing(true);
    setError("");

    try {
      if (step === "power") {
        setPowerRect(box);
        setStatus("正在识别框选的战力数字…");
        const powerOcr = await recognizePowerInRect(
          sourceFileRef.current ?? imageSource,
          box,
        );
        setPowerPreview(powerOcr.previewDataUrl);
        setOcrPowerTopText(powerOcr.powerTopText);
        setOcrText(powerOcr.text);

        if (!powerOcr.ok || powerOcr.combatPower == null) {
          setPowersOk(false);
          setPowerTop(null);
          setCombatPower(null);
          setStatus(
            powerOcr.error ||
              "未识别到 4–6 位战力，请把框套在战斗力数字上再框一次",
          );
          return;
        }

        setPowersOk(true);
        setPowerTop(powerOcr.combatPower);
        setCombatPower(powerOcr.combatPower);
        setClickStep("name");
        resetNameState();
        setStatus(
          `战力已识别：${powerOcr.combatPower}。请只框「${uploadName}」的名字，不要带上称号和其他字符`,
        );
        return;
      }

      setNameRect(box);
      setStatus("正在识别框选的名字…");
      const nameOcr = await recognizeNameInRect(
        sourceFileRef.current ?? imageSource,
        box,
        uploadName,
      );
      setOcrNameText(nameOcr.nameText);
      setNamePreview(nameOcr.previewDataUrl);

      const nameHit = extractDetectedName(nameOcr.nameText, uploadName);
      setPreviewNameOk(nameHit.matched);

      if (!nameHit.matched) {
        setStatus(
          nameHit.detectedName
            ? `框选区域识别为「${nameHit.detectedName}」，与「${uploadName}」不一致，请框住该角色的名字`
            : `未识别到「${uploadName}」，请对准角色名再框一次`,
        );
        return;
      }

      if (powersOk && powerTop != null) {
        setCombatPower(powerTop);
        setStatus(
          `校验通过：${uploadName} · 战力 ${powerTop}，可以提交上榜`,
        );
      } else {
        setClickStep("power");
        setStatus("名字已确认，但战力未识别，请先框选战斗力数字");
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      if (
        message.includes("稍后再试") ||
        message.includes("超时") ||
        message.includes("卡住") ||
        message.includes("连不上")
      ) {
        setStatus(message);
      } else {
        setStatus(
          step === "power"
            ? "战力识别失败，请再框一次战斗力数字"
            : "名字识别失败，请再框一次角色名",
        );
      }
      if (step === "power") setPowersOk(false);
      else setPreviewNameOk(false);
    } finally {
      setRecognizing(false);
    }
  }

  function onPaste(e: React.ClipboardEvent) {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (!item.type.startsWith("image/")) continue;
      e.preventDefault();
      const file = item.getAsFile();
      if (file) void handleImage(file);
      return;
    }
  }

  function onFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) void handleImage(file);
    e.target.value = "";
  }

  const canSubmit =
    Boolean(member) &&
    uploadReady &&
    previewNameOk === true &&
    powersOk === true &&
    combatPower != null &&
    Boolean(ocrNameText) &&
    profession != null;

  async function submit() {
    if (!member) {
      setError("请先选择身份登录");
      return;
    }
    if (helpUpload && !helpTarget) {
      setError("请先选择要帮的成员");
      return;
    }
    if (!profession) {
      setError("请选择职业");
      return;
    }
    if (!canSubmit) {
      setError("请先框选战斗力数字，再框选角色名字通过校验");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const imageForSave = imageData
        ? await compressAuctionItemImage(imageData)
        : null;
      const res = await fetch("/api/leaderboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ocrText,
          ocrNameText,
          ocrPowerTopText,
          powerTop,
          profession,
          imageData: imageForSave,
          targetMemberId: helpUpload && helpTarget ? helpTarget.id : member.id,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.error === LEADERBOARD_UPLOAD_CLOSED_MESSAGE) {
          setUploadClosedOpen(true);
        }
        setError(data.error || "提交失败");
        return;
      }
      setEntries(data.board.entries);
      setMissing(data.board.missing || []);
      setStats(data.board.stats);
      setMessage(
        helpUpload && helpTarget
          ? `已帮「${helpTarget.name}」更新战力：${data.combatPower}`
          : `已更新战力：${data.combatPower}`,
      );
      setShowUpload(false);
    } catch {
      setError("网络错误");
    } finally {
      setBusy(false);
    }
  }

  async function removeSelf() {
    if (!member) return;
    if (!window.confirm("确认从排行榜移除自己的战力记录？")) return;
    const res = await fetch("/api/leaderboard", { method: "DELETE" });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error || "移除失败");
      return;
    }
    setEntries(data.board.entries);
    setMissing(data.board.missing || []);
    setStats(data.board.stats);
    setMessage("已移除自己的记录");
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
      const data = await res.json();
      if (!res.ok) {
        setViewer({
          name: entry.memberName,
          power: entry.combatPower,
          loading: false,
          imageData: null,
          error: data.error || "加载截图失败",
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

  const top1 = entries.find((e) => e.rank === 1) ?? null;
  const top2 = entries.find((e) => e.rank === 2) ?? null;
  const top3 = entries.find((e) => e.rank === 3) ?? null;
  const myEntry = member
    ? entries.find((e) => e.memberId === member.id)
    : null;

  function podiumSlot(
    entry: LeaderboardEntry | null,
    rank: 1 | 2 | 3,
  ) {
    return (
      <div className={`lb-podium-slot rank-${rank}`} style={podiumSlotStyle()}>
        <div
          className={`lb-podium-card ${
            entry?.belowThreshold ? "is-fail" : ""
          }`}
          style={podiumCardStyle(
            rank,
            Boolean(entry?.belowThreshold),
            Boolean(entry?.spotCheckSelected),
          )}
        >
          <RankCircle rank={rank} />
          {entry ? (
            <>
              <div className="flex flex-wrap items-center justify-center gap-1 px-1">
                <NameButton entry={entry} onOpen={openScreenshot} />
                <ProfessionTag profession={entry.profession} />
              </div>
              <p className="mt-3 text-xl font-bold text-[var(--accent-gold)]">
                {formatPower(entry.combatPower)}
              </p>
              <p className="mt-0.5 text-[10px] text-[var(--text-muted)]">
                战斗力
              </p>
              <p className="mt-2 text-[10px] text-[var(--text-muted)]">
                {entry.updatedAt}
              </p>
              {spotCheckNote(entry, true)}
            </>
          ) : (
            <p className="mt-6 text-xs text-[var(--text-muted)]">虚位以待</p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <div className="lb-shell">
        <header className="relative mb-2 flex items-center justify-between gap-2">
          <button
            type="button"
            className="btn-ghost rounded-full px-3 text-sm"
            style={ghostButtonStyle}
            onClick={() => router.push(member ? "/home" : "/admin")}
          >
            返回导航
          </button>
          <p className="text-xs text-[var(--text-muted)]">
            {member?.name ?? ""}
          </p>
        </header>

        <h1 className="lb-title">战斗力排行榜</h1>

        <section className="lb-podium" style={podiumStyle} aria-label="前三名">
          {podiumSlot(top2, 2)}
          {podiumSlot(top1, 1)}
          {podiumSlot(top3, 3)}
        </section>

        {member && (
          <>
            <div className="lb-cta-row" style={ctaRowStyle}>
              <button
                type="button"
                className="lb-cta"
                style={primaryCtaStyle}
                onClick={() => openUpload(false)}
              >
                我要上榜
              </button>
              <button
                type="button"
                className="lb-cta-secondary"
                style={helpUploadButtonStyle}
                onClick={() => openUpload(true)}
              >
                帮他上传
              </button>
            </div>
            <p className="lb-hint">
              上传本人战斗力截图，或帮别人用他的截图上榜。按提示一步一步框选战力和名字
            </p>
          </>
        )}

        {!member && (
          <p className="lb-hint mt-6">
            请先在首页选择身份登录后，再上传本人战力截图上榜。
          </p>
        )}

        {member && showUpload && (
          <section className="mt-4 rounded-2xl border border-[var(--border-soft)] bg-[rgba(18,22,34,0.95)] p-4">
            <h2 className="text-sm font-medium text-[var(--text-muted)]">
              {helpUpload
                ? helpTarget
                  ? `帮「${helpTarget.name}」上传战力截图`
                  : "帮他上传战力截图"
                : "上传本人战力截图"}
            </h2>
            {helpUpload && (
              <div className="mt-3">
                {helpTarget ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e8a84a]/50 bg-[#2a2416] px-3 py-2">
                    <p className="text-sm text-[#f6edd4]">
                      正在帮「{helpTarget.name}」上传，请用他的截图
                    </p>
                    <button
                      type="button"
                      className="lb-switch-btn"
                      style={switchMemberButtonStyle}
                      onClick={() => {
                        resetUploadDraft();
                        setHelpTarget(null);
                      }}
                    >
                      换人
                    </button>
                  </div>
                ) : (
                  <>
                    <p className="text-sm text-[var(--text-muted)]">
                      先选要帮的成员，再用他的截图框选战力和名字
                    </p>
                    <input
                      className="field mt-2"
                      placeholder="搜索成员名字"
                      value={rosterQuery}
                      onChange={(e) => setRosterQuery(e.target.value)}
                    />
                    <div className="mt-3 flex max-h-56 flex-wrap content-start gap-2 overflow-y-auto">
                      {visibleRoster.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          className="member-chip"
                          onClick={() => {
                            resetUploadDraft();
                            setHelpTarget(item);
                          }}
                        >
                          <span className="text-sm font-medium">{item.name}</span>
                        </button>
                      ))}
                      {visibleRoster.length === 0 && (
                        <p className="text-sm text-[var(--text-muted)]">
                          {rosterNeedle ? "没有叫这个名字的成员" : "暂无可选成员"}
                        </p>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}
            {uploadReady && (
            <>
            <fieldset className="mt-3">
              <legend className="text-xs text-[var(--text-muted)]">
                职业（单选）
              </legend>
              <div className="mt-2 flex flex-wrap gap-2">
                {LEADERBOARD_PROFESSIONS.map((name) => {
                  const selected = profession === name;
                  return (
                    <label
                      key={name}
                      className={`flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-2 text-sm ${
                        selected
                          ? "border-[#e8a84a] bg-[#2a2416] text-[#f6edd4]"
                          : "border-[var(--border-soft)] text-[var(--text-muted)]"
                      }`}
                    >
                      <input
                        type="radio"
                        name="leaderboard-profession"
                        className="accent-[#e8a84a]"
                        checked={selected}
                        onChange={() => setProfession(name)}
                      />
                      {name}
                    </label>
                  );
                })}
              </div>
            </fieldset>
            <ol className="mt-3 grid gap-2">
              {[
                helpUpload ? "选择他的职业" : "选择自己的职业",
                "上传完整游戏界面截图",
                "框选战斗力数字",
                `框选名字「${uploadName}」`,
              ].map((label, index) => {
                const stepNo = index + 1;
                const current =
                  (!profession && stepNo === 1) ||
                  (Boolean(profession) && !imageData && stepNo === 2) ||
                  (Boolean(imageData) && !powersOk && stepNo === 3) ||
                  (Boolean(powersOk) && previewNameOk !== true && stepNo === 4);
                const done =
                  (stepNo === 1 && Boolean(profession)) ||
                  (stepNo === 2 && Boolean(imageData)) ||
                  (stepNo === 3 && powersOk === true) ||
                  (stepNo === 4 && previewNameOk === true);
                return (
                  <li
                    key={label}
                    className={`rounded-xl border px-3 py-2 text-base font-semibold ${
                      current
                        ? "border-[#e8a84a] bg-[#2a2416] text-[#f6edd4]"
                        : done
                          ? "border-emerald-700/60 text-emerald-300"
                          : "border-[var(--border-soft)] text-[var(--text-muted)]"
                    }`}
                  >
                    {stepNo}. {label}
                  </li>
                );
              })}
            </ol>

            <div className="mt-4 rounded-2xl border-2 border-[#e8a84a] bg-[#2a2416] px-4 py-4">
              <p className="text-sm font-semibold tracking-wide text-[#e8a84a]">
                {!profession
                  ? "第 1 步，共 4 步"
                  : !imageData
                    ? "第 2 步，共 4 步"
                    : !powersOk
                      ? "第 3 步，共 4 步"
                      : previewNameOk === true
                        ? "可以提交"
                        : "第 4 步，共 4 步"}
              </p>
              <p className="mt-2 text-2xl font-bold leading-snug text-[#fff6df]">
                {!profession
                  ? helpUpload
                    ? "先点选他的职业"
                    : "先点选你的职业"
                  : !imageData
                    ? helpUpload
                      ? "上传或粘贴他的截图"
                      : "上传或粘贴本人截图"
                    : !powersOk
                      ? "请框住战斗力数字"
                      : previewNameOk === true
                        ? "战力和名字都对上了"
                        : `请框住名字「${uploadName}」`}
              </p>
              <p className="mt-2 text-lg font-medium leading-7 text-[#f6edd4]">
                {!profession
                  ? "职业选好后，再上传截图。"
                  : !imageData
                    ? "用完整游戏界面截图。下面的示例图是管理员放的，照着框就行。"
                    : !powersOk
                      ? "在下面的截图上按住拖出一个框，只框战斗力数字，不要带上称号和其他字符。数字是 4 到 6 位。"
                      : previewNameOk === true
                        ? "确认职业后，点提交上榜。"
                        : "再拖一个框，只框名字，不要带上称号和其他字符。"}
              </p>
              {!imageData && (examples.power || examples.name) && (
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {examples.power && (
                    <figure>
                      <figcaption className="mb-1 text-base font-semibold text-[#fff6df]">
                        战力只框数字
                        <span className="mt-0.5 block text-xs font-medium text-[var(--text-muted)]">
                          点击放大查看
                        </span>
                      </figcaption>
                      <button
                        type="button"
                        className="block w-full"
                        onClick={() =>
                          setExampleViewer({
                            src: `/api/leaderboard/examples?kind=power&t=${exampleStamp}`,
                            alt: "战力框选示例",
                          })
                        }
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={`/api/leaderboard/examples?kind=power&t=${exampleStamp}`}
                          alt="战力框选示例，点击放大"
                          className="max-h-28 w-full cursor-zoom-in rounded-xl border border-[#e8a84a]/50 bg-black object-contain"
                        />
                      </button>
                    </figure>
                  )}
                  {examples.name && (
                    <figure>
                      <figcaption className="mb-1 text-base font-semibold text-[#fff6df]">
                        名字只框名字
                        <span className="mt-0.5 block text-xs font-medium text-[var(--text-muted)]">
                          点击放大查看
                        </span>
                      </figcaption>
                      <button
                        type="button"
                        className="block w-full"
                        onClick={() =>
                          setExampleViewer({
                            src: `/api/leaderboard/examples?kind=name&t=${exampleStamp}`,
                            alt: "名字框选示例",
                          })
                        }
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={`/api/leaderboard/examples?kind=name&t=${exampleStamp}`}
                          alt="名字框选示例，点击放大"
                          className="max-h-28 w-full cursor-zoom-in rounded-xl border border-[#e8a84a]/50 bg-black object-contain"
                        />
                      </button>
                    </figure>
                  )}
                </div>
              )}
              {imageData && !powersOk && examples.power && (
                <figure className="mt-3">
                  <figcaption className="mb-1 text-base font-semibold text-[#fff6df]">
                    只框战斗力数字，不要带上称号和其他字符
                    <span className="mt-0.5 block text-xs font-medium text-[var(--text-muted)]">
                      点击放大查看
                    </span>
                  </figcaption>
                  <button
                    type="button"
                    className="block w-full"
                    onClick={() =>
                      setExampleViewer({
                        src: `/api/leaderboard/examples?kind=power&t=${exampleStamp}`,
                        alt: "战力框选示例",
                      })
                    }
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={`/api/leaderboard/examples?kind=power&t=${exampleStamp}`}
                      alt="战力框选示例，点击放大"
                      className="max-h-28 w-full cursor-zoom-in rounded-xl border border-[#e8a84a]/50 bg-black object-contain"
                    />
                  </button>
                </figure>
              )}
              {imageData && powersOk && previewNameOk !== true && examples.name && (
                <figure className="mt-3">
                  <figcaption className="mb-1 text-base font-semibold text-[#fff6df]">
                    只框名字，不要带上称号和其他字符
                    <span className="mt-0.5 block text-xs font-medium text-[var(--text-muted)]">
                      点击放大查看
                    </span>
                  </figcaption>
                  <button
                    type="button"
                    className="block w-full"
                    onClick={() =>
                      setExampleViewer({
                        src: `/api/leaderboard/examples?kind=name&t=${exampleStamp}`,
                        alt: "名字框选示例",
                      })
                    }
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={`/api/leaderboard/examples?kind=name&t=${exampleStamp}`}
                      alt="名字框选示例，点击放大"
                      className="max-h-28 w-full cursor-zoom-in rounded-xl border border-[#e8a84a]/50 bg-black object-contain"
                    />
                  </button>
                </figure>
              )}
            </div>

            <div
              ref={pasteRef}
              tabIndex={0}
              onPaste={onPaste}
              className="mt-3 rounded-xl border border-dashed border-[rgba(255,255,255,0.18)] bg-[#0f1320] px-4 py-4 text-center outline-none focus:border-[rgba(232,168,74,0.5)]"
            >
              {imageData ? (
                <div className="lb-shot-scroll">
                <div className="relative mx-auto inline-block">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    ref={shotRef}
                    src={imageData}
                    alt="战力截图，先框选战斗力数字，再框选名字"
                    draggable={false}
                    className={`block h-auto w-[min(180vw,760px)] max-w-none touch-none rounded-lg object-contain ${
                      recognizing ? "opacity-70" : "cursor-crosshair"
                    }`}
                    onLoad={() => setShotLayout((n) => n + 1)}
                    onPointerDown={onBoxPointerDown}
                    onPointerMove={onBoxPointerMove}
                    onPointerUp={onBoxPointerUp}
                    onPointerCancel={onBoxPointerUp}
                  />
                  {powerRect && shotRef.current && (
                    <span
                      className="pointer-events-none absolute border-2 border-[#fbbf24] bg-[rgba(251,191,36,0.18)]"
                      style={boxStyle(shotRef.current, powerRect)}
                    />
                  )}
                  {nameRect && shotRef.current && (
                    <span
                      className="pointer-events-none absolute border-2 border-[#5eead4] bg-[rgba(94,234,212,0.18)]"
                      style={boxStyle(shotRef.current, nameRect)}
                    />
                  )}
                  {draftRect && shotRef.current && !shotZoom && (
                    <span
                      className="pointer-events-none absolute border-2 border-white/80 bg-white/10"
                      style={boxStyle(shotRef.current, draftRect)}
                    />
                  )}
                </div>
                </div>
              ) : (
                <p className="min-h-[100px] py-8 text-sm text-[var(--text-muted)]">
                  点击此处后 Ctrl+V 粘贴截图，或选择文件上传
                </p>
              )}
            </div>
            {imageData && (
              <button
                type="button"
                className="lb-zoom-open"
                style={zoomOpenButtonStyle}
                onClick={openShotZoom}
              >
                放大图片框选
              </button>
            )}

            {(powerPreview || namePreview) && (
              <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-[var(--text-muted)]">
                {powerPreview && (
                  <div className="flex items-center gap-2">
                    <span>战力截取预览：</span>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={powerPreview}
                      alt="战力区域预览"
                      className="h-10 rounded border border-[var(--border-soft)] bg-black object-contain"
                    />
                  </div>
                )}
                {namePreview && (
                  <div className="flex items-center gap-2">
                    <span>名字截取预览：</span>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={namePreview}
                      alt="名字区域预览"
                      className="h-16 max-w-[18rem] rounded border border-[var(--border-soft)] bg-black object-contain"
                    />
                  </div>
                )}
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <label className="btn-ghost cursor-pointer text-sm" style={ghostButtonStyle}>
                选择图片
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={onFileChange}
                />
              </label>
              {imageData && (
                <button
                  type="button"
                  className="lb-clear-image"
                  style={clearImageButtonStyle}
                  disabled={recognizing}
                  onClick={clearUploadedImage}
                >
                  清除图片
                </button>
              )}
              {imageData && (
                <button
                  type="button"
                  className="btn-ghost text-sm"
                  style={ghostButtonStyle}
                  disabled={recognizing}
                  onClick={() => {
                    resetPowerState();
                    resetNameState();
                    setStatus("请只框战斗力数字，不要带上称号和其他字符（4–6 位）");
                  }}
                >
                  重选战力
                </button>
              )}
              <button
                type="button"
                className="rounded-xl bg-[#e8a84a] px-4 py-2 text-sm font-semibold text-[#2a1c05] disabled:opacity-50"
                style={submitButtonStyle}
                disabled={busy || !canSubmit}
                onClick={submit}
              >
                {busy ? "提交中…" : "提交上榜"}
              </button>
              {!helpUpload && myEntry && (
                <button
                  type="button"
                  className="btn-ghost text-sm"
                  style={ghostButtonStyle}
                  onClick={removeSelf}
                >
                  移除我的记录
                </button>
              )}
            </div>

            {status && (
              <p className="mt-3 text-lg font-semibold leading-7 text-[#fff6df]">{status}</p>
            )}
            <div className="mt-2 flex flex-wrap gap-3 text-xs">
              {powersOk != null && (
                <span
                  className={
                    powersOk ? "text-emerald-400" : "text-[var(--accent-crimson)]"
                  }
                >
                  战力识别：
                  {powersOk
                    ? `已识别（${combatPower}）`
                    : `未识别（${powerTop ?? "-"}）`}
                </span>
              )}
              {previewNameOk != null && (
                <span
                  className={
                    previewNameOk
                      ? "text-emerald-400"
                      : "text-[var(--accent-crimson)]"
                  }
                >
                  名字校验：{previewNameOk ? "一致" : "不一致"}
                </span>
              )}
            </div>
            </>
            )}
          </section>
        )}

        {message && (
          <p className="mt-3 text-center text-sm text-emerald-400">{message}</p>
        )}
        {error && (
          <p className="mt-3 text-center text-sm text-[var(--accent-crimson)]">
            {error}
          </p>
        )}

        <section className="lb-board" style={boardStyle}>
          <div className="lb-board-head" style={boardHeadStyle}>
            <h2 className="text-lg font-bold">完整排名</h2>
            <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
              {stats.filterEnabled
                ? "已开启职业战力筛选。红框表示未达本职业合格线，拍卖结束不分红。"
                : "当前未开启战力筛选。"}
              {" "}
              平均战斗力{" "}
              <span className="text-[var(--accent-gold)]">
                {stats.average ? formatPower(stats.average) : "-"}
              </span>
            </p>
            {stats.filterEnabled && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {LEADERBOARD_PROFESSIONS.map((profession) => {
                  const line = stats.professionThresholds?.[profession];
                  return (
                    <span key={profession} className="lb-line-chip" style={lineChipStyle}>
                      {profession}{" "}
                      {line ? formatPower(line) : "未设"}
                    </span>
                  );
                })}
              </div>
            )}
          </div>

          {entries.length === 0 ? (
            <p className="px-4 py-10 text-center text-sm text-[var(--text-muted)]">
              暂无上榜数据
            </p>
          ) : (
            <ul className="lb-card-list" style={cardListStyle}>
              {entries.map((entry) => (
                <li
                  key={entry.id}
                  className={`lb-card ${
                    member && entry.memberId === member.id ? "me" : ""
                  } ${entry.belowThreshold ? "is-fail" : ""}`}
                  style={rankCardStyle(
                    entry.belowThreshold,
                    Boolean(member && entry.memberId === member.id),
                    Boolean(entry.spotCheckSelected),
                  )}
                >
                  <RankCircle rank={entry.rank} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1">
                      <NameButton entry={entry} onOpen={openScreenshot} />
                      <ProfessionTag profession={entry.profession} />
                    </div>
                    <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                      {entry.updatedAt}
                      {!entry.hasImage && " · 无截图"}
                    </p>
                    {entry.belowThreshold && (
                      <p className="mt-1 text-[11px] font-semibold text-[#ff8d84]">
                        战力不合格，不分红
                      </p>
                    )}
                    {spotCheckNote(entry)}
                  </div>
                  <div className="flex items-center gap-2">
                    <p className="lb-power">{formatPower(entry.combatPower)}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {stats.filterEnabled && missing.length > 0 && (
          <section className="lb-board mt-4" style={{ ...boardStyle, marginTop: 16 }}>
            <div className="lb-board-head" style={boardHeadStyle}>
              <h2 className="text-lg font-bold">未上传战力</h2>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                这些人还没有上榜，开启筛选后拍卖结束不分红。
              </p>
            </div>
            <ul className="lb-card-list" style={cardListStyle}>
              {missing.map((person) => (
                <li
                  key={person.memberId}
                  className="lb-card is-fail"
                  style={rankCardStyle(true, false)}
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-[var(--accent-crimson)]">
                      {person.memberName}
                    </p>
                    <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                      未上传战力 · 不分红
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        <p className="lb-footer">
          共 {stats.count} 人 · 点击有截图的名字可查看大图互相检查
          {stats.filterEnabled && " · 红框表示不能参加分红"}
        </p>
      </div>

        {shotZoom && imageData && (
          <div className="lb-zoom-overlay" style={zoomOverlayStyle} role="dialog" aria-modal="true" aria-label="放大图片框选">
            <p className="lb-zoom-step" style={zoomCaptionStyle}>
              {!powersOk
                ? "先框战斗力数字"
                : previewNameOk === true
                  ? "战力和名字都对上了"
                  : `再框名字「${uploadName}」`}
            </p>
            <div
              ref={zoomStageRef}
              className="lb-zoom-stage"
              style={{ position: "absolute", inset: 0, padding: "42px 0 108px" }}
              onScroll={() => setShotLayout((n) => n + 1)}
            >
              <div
                className="relative inline-block"
                style={{ width: shotFitWidth * shotZoomLevel }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  ref={zoomShotRef}
                  src={imageData}
                  alt="放大后的战力截图，可移动画面并框选"
                  draggable={false}
                  className={`block h-auto w-full rounded-lg ${
                    shotPanMode ? "cursor-grab" : "touch-none cursor-crosshair"
                  } ${recognizing ? "opacity-70" : ""}`}
                  onLoad={() => setShotLayout((n) => n + 1)}
                  onPointerDown={onBoxPointerDown}
                  onPointerMove={onBoxPointerMove}
                  onPointerUp={onBoxPointerUp}
                  onPointerCancel={onBoxPointerUp}
                />
                {powerRect && zoomShotRef.current && shotLayout >= 0 && (
                  <span
                    className="pointer-events-none absolute border-2 border-[#fbbf24] bg-[rgba(251,191,36,0.18)]"
                    style={boxStyle(zoomShotRef.current, powerRect)}
                  />
                )}
                {nameRect && zoomShotRef.current && (
                  <span
                    className="pointer-events-none absolute border-2 border-[#5eead4] bg-[rgba(94,234,212,0.18)]"
                    style={boxStyle(zoomShotRef.current, nameRect)}
                  />
                )}
                {draftRect && zoomShotRef.current && (
                  <span
                    className="pointer-events-none absolute border-2 border-white/80 bg-white/10"
                    style={boxStyle(zoomShotRef.current, draftRect)}
                  />
                )}
              </div>
            </div>
            <div className="lb-zoom-tools" style={zoomToolsStyle}>
              <button
                type="button"
                className={shotPanMode ? "lb-zoom-tool is-on" : "lb-zoom-tool"}
                style={zoomToolStyle(shotPanMode)}
                onClick={() => setShotPanMode(true)}
              >
                移动画面
              </button>
              <button
                type="button"
                className={!shotPanMode ? "lb-zoom-tool is-on" : "lb-zoom-tool"}
                style={zoomToolStyle(!shotPanMode)}
                onClick={() => setShotPanMode(false)}
              >
                开始框选
              </button>
              <button
                type="button"
                className="lb-zoom-tool"
                style={zoomToolStyle(false)}
                onClick={() => {
                  setShotZoomLevel((level) => Math.min(3, level + 0.5));
                  setShotLayout((n) => n + 1);
                }}
              >
                放大
              </button>
              <button
                type="button"
                className="lb-zoom-tool"
                style={zoomToolStyle(false)}
                onClick={() => {
                  setShotZoomLevel((level) => Math.max(1, level - 0.5));
                  setShotLayout((n) => n + 1);
                }}
              >
                缩小
              </button>
              <button
                type="button"
                className="lb-zoom-close"
                style={zoomCloseStyle}
                onClick={() => setShotZoom(false)}
              >
                关闭
              </button>
            </div>
            {status && (
              <p
                className="lb-zoom-status"
                style={{
                  position: "absolute",
                  left: 12,
                  right: 12,
                  bottom: 78,
                  zIndex: 2,
                  margin: 0,
                  textAlign: "center",
                  color: "#f6edd4",
                  fontSize: 13,
                  fontWeight: 600,
                  pointerEvents: "none",
                }}
              >
                {status}
              </p>
            )}
          </div>
        )}

        {uploadClosedOpen && (
          <div className="lb-block-overlay" style={blockOverlayStyle} role="dialog" aria-modal="true" aria-label="禁止上传战力">
            <p className="lb-block-text">{LEADERBOARD_UPLOAD_CLOSED_MESSAGE}</p>
            <button
              type="button"
              className="lb-block-close"
              style={blockCloseStyle}
              onClick={() => setUploadClosedOpen(false)}
            >
              知道了
            </button>
          </div>
        )}

        {exampleViewer && (
          <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/90 px-4 py-6">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={exampleViewer.src}
              alt={exampleViewer.alt}
              className="max-h-[52dvh] w-auto max-w-[min(92vw,640px)] rounded-xl bg-black object-contain"
            />
            <button
              type="button"
              className="mt-5 shrink-0 rounded-[22px] font-bold tracking-[0.28em] text-[#2a1c05] active:translate-y-px"
              style={{
                width: "min(92vw, 480px)",
                height: 108,
                fontSize: 28,
                whiteSpace: "nowrap",
                border: "1px solid #f8e2a8",
                background:
                  "linear-gradient(180deg, #ffe7a8 0%, #f0c15a 42%, #d4922e 100%)",
                boxShadow:
                  "inset 0 1px 0 rgba(255,255,255,0.72), inset 0 -3px 0 rgba(120,70,10,0.28), 0 10px 24px rgba(0,0,0,0.45)",
              }}
              onClick={() => setExampleViewer(null)}
            >
              关闭
            </button>
          </div>
        )}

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
                className="max-h-[70vh] w-full rounded-xl object-contain bg-black"
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
