import { NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/auth";
import {
  completeLeaderboardSpotCheck,
  drawLeaderboardSpotCheck,
} from "@/lib/db";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const admin = await requireAdminSession();
  if (!admin) {
    return NextResponse.json({ error: "需要管理员登录" }, { status: 401 });
  }
  const body = await request.json().catch(() => null);
  const action = String(body?.action ?? "");
  try {
    if (action === "draw") {
      const rawCap = body?.maxPower;
      const maxPower =
        rawCap == null || rawCap === ""
          ? null
          : Number(rawCap);
      const board = drawLeaderboardSpotCheck(Number(body?.count), maxPower);
      return NextResponse.json({ ok: true, board, spotCheck: board.spotCheck });
    }
    if (action === "complete") {
      const memberId = Number(body?.memberId);
      if (!Number.isFinite(memberId) || memberId <= 0) {
        return NextResponse.json({ error: "请选择要完成的成员" }, { status: 400 });
      }
      const result = completeLeaderboardSpotCheck(memberId);
      return NextResponse.json({
        ok: true,
        roundFinished: result.roundFinished,
        board: result.board,
        spotCheck: result.board.spotCheck,
      });
    }
    return NextResponse.json({ error: "未知操作" }, { status: 400 });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "抽查失败" },
      { status: 400 },
    );
  }
}
