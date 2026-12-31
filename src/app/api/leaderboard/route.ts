import { NextResponse } from "next/server";
import { getAdminSession, requireMemberSession } from "@/lib/auth";
import {
  deleteLeaderboardEntry,
  getLeaderboardBoard,
  getLeaderboardUploadEnabled,
  getMemberById,
  upsertLeaderboardEntry,
} from "@/lib/db";
import { LEADERBOARD_UPLOAD_CLOSED_MESSAGE } from "@/lib/leaderboard/powerGate";
import { isInternalAccountName } from "@/lib/members/internalAccounts";
import { parseCombatPowerScreenshot } from "@/lib/leaderboard/parse";
import { parseLeaderboardProfession } from "@/lib/leaderboard/profession";
import {
  readJsonBodyCapped,
  sanitizeAuctionItemImage,
} from "@/lib/auction/itemImage";

export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json(getLeaderboardBoard());
}

export async function POST(request: Request) {
  const member = await requireMemberSession();
  if (!member) {
    return NextResponse.json({ error: "请先选择身份登录" }, { status: 401 });
  }
  if (isInternalAccountName(member.name)) {
    return NextResponse.json(
      { error: "内部账号不参加战力排行榜" },
      { status: 403 },
    );
  }
  if (!getLeaderboardUploadEnabled()) {
    return NextResponse.json(
      { error: LEADERBOARD_UPLOAD_CLOSED_MESSAGE },
      { status: 403 },
    );
  }

  const parsedBody = await readJsonBodyCapped(request, 1_500_000);
  if (parsedBody.tooLarge) {
    return NextResponse.json(
      { error: "截图太大，已阻止以免卡住服务器。请重新粘贴后再提交" },
      { status: 413 },
    );
  }
  const body = (parsedBody.body ?? null) as Record<string, unknown> | null;
  const ocrText = String(body?.ocrText ?? "");
  const ocrNameText = String(body?.ocrNameText ?? "");
  const ocrPowerTopText = String(body?.ocrPowerTopText ?? "");
  const powerTop =
    typeof body?.powerTop === "number" ? body.powerTop : null;
  const imageData = sanitizeAuctionItemImage(body?.imageData);
  const profession = parseLeaderboardProfession(body?.profession);

  if (!profession) {
    return NextResponse.json({ error: "请选择职业" }, { status: 400 });
  }

  if (!ocrNameText.trim()) {
    return NextResponse.json(
      { error: "请先在截图上框选角色名完成校验" },
      { status: 400 },
    );
  }

  const targetMemberId = Number(body?.targetMemberId);
  let targetId = member.id;
  let targetName = member.name;
  if (Number.isFinite(targetMemberId) && targetMemberId > 0) {
    const target = getMemberById(targetMemberId);
    if (!target || target.status === "exited") {
      return NextResponse.json(
        { error: "要帮的成员不存在或已清退" },
        { status: 404 },
      );
    }
    if (isInternalAccountName(target.name)) {
      return NextResponse.json(
        { error: "内部账号不参加战力排行榜" },
        { status: 403 },
      );
    }
    targetId = target.id;
    targetName = target.name;
  }

  const parsed = parseCombatPowerScreenshot(
    {
      nameText: ocrNameText,
      powerTop,
      powerTopText: ocrPowerTopText || ocrText,
    },
    targetName,
  );
  if (!parsed.ok || parsed.combatPower == null) {
    return NextResponse.json(
      {
        error: parsed.error || "识别失败",
        detectedName: parsed.detectedName,
        combatPower: parsed.combatPower,
        powerTop: parsed.powerTop,
      },
      { status: 400 },
    );
  }

  upsertLeaderboardEntry({
    memberId: targetId,
    memberName: targetName,
    combatPower: parsed.combatPower,
    ocrName: parsed.detectedName || targetName,
    profession,
    imageData,
  });

  return NextResponse.json({
    ok: true,
    combatPower: parsed.combatPower,
    detectedName: parsed.detectedName,
    memberId: targetId,
    memberName: targetName,
    board: getLeaderboardBoard(),
  });
}

export async function DELETE(request: Request) {
  const { searchParams } = new URL(request.url);
  const memberIdParam = searchParams.get("memberId");
  const memberId = memberIdParam ? Number(memberIdParam) : NaN;
  const member = await requireMemberSession();
  const admin = await getAdminSession();

  if (!member && !admin) {
    return NextResponse.json({ error: "未授权" }, { status: 401 });
  }

  if (admin && Number.isFinite(memberId) && memberId > 0) {
    const removed = deleteLeaderboardEntry(memberId);
    if (!removed) {
      return NextResponse.json(
        { error: "该成员没有上榜记录", board: getLeaderboardBoard() },
        { status: 404 },
      );
    }
    return NextResponse.json({
      ok: true,
      removed: true,
      board: getLeaderboardBoard(),
    });
  }

  if (member) {
    const removed = deleteLeaderboardEntry(member.id);
    return NextResponse.json({
      ok: true,
      removed,
      board: getLeaderboardBoard(),
    });
  }

  return NextResponse.json({ error: "缺少成员 ID" }, { status: 400 });
}
