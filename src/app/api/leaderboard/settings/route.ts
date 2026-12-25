import { NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/auth";
import {
  getLeaderboardBoard,
  getLeaderboardPowerFilterEnabled,
  getLeaderboardProfessionThresholds,
  getLeaderboardUploadEnabled,
  setLeaderboardPowerSettings,
} from "@/lib/db";
import {
  parseProfessionThresholds,
  professionThresholdsComplete,
} from "@/lib/leaderboard/powerGate";

export const runtime = "nodejs";

function settingsPayload() {
  const board = getLeaderboardBoard();
  return {
    filterEnabled: getLeaderboardPowerFilterEnabled(),
    uploadEnabled: getLeaderboardUploadEnabled(),
    professionThresholds: getLeaderboardProfessionThresholds(),
    board,
    spotCheck: board.spotCheck,
  };
}

export async function GET() {
  const admin = await requireAdminSession();
  if (!admin) {
    return NextResponse.json({ error: "需要管理员登录" }, { status: 401 });
  }
  return NextResponse.json(settingsPayload());
}

export async function PATCH(request: Request) {
  const admin = await requireAdminSession();
  if (!admin) {
    return NextResponse.json({ error: "需要管理员登录" }, { status: 401 });
  }
  const body = await request.json().catch(() => null);
  const professionThresholds = parseProfessionThresholds(
    body?.professionThresholds,
  );
  const filterEnabled = Boolean(body?.filterEnabled);
  const uploadEnabled = body?.uploadEnabled !== false;
  if (filterEnabled && !professionThresholdsComplete(professionThresholds)) {
    return NextResponse.json(
      { error: "开启战力筛选前，请填好每个职业的战力合格线" },
      { status: 400 },
    );
  }
  try {
    setLeaderboardPowerSettings({
      filterEnabled,
      uploadEnabled,
      professionThresholds,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "保存失败" },
      { status: 400 },
    );
  }
  return NextResponse.json({
    ok: true,
    ...settingsPayload(),
  });
}
