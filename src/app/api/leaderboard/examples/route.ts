import { NextResponse } from "next/server";
import { getAdminSession, getMemberSession, requireAdminSession } from "@/lib/auth";
import {
  isLeaderboardExampleKind,
  leaderboardExampleStatus,
  readLeaderboardExample,
  saveLeaderboardExample,
} from "@/lib/leaderboard/examples";
import { readJsonBodyCapped } from "@/lib/auction/itemImage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function signedIn() {
  const member = await getMemberSession();
  const admin = await getAdminSession();
  return Boolean(member || admin);
}

export async function GET(request: Request) {
  if (!(await signedIn())) {
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  }
  const kind = new URL(request.url).searchParams.get("kind");
  if (!kind) {
    return NextResponse.json(leaderboardExampleStatus());
  }
  if (!isLeaderboardExampleKind(kind)) {
    return NextResponse.json({ error: "示例图类型不对" }, { status: 400 });
  }
  const bytes = readLeaderboardExample(kind);
  if (!bytes) {
    return NextResponse.json({ error: "还没有这张示例图" }, { status: 404 });
  }
  return new NextResponse(bytes, {
    headers: {
      "Content-Type": "image/jpeg",
      "Cache-Control": "private, max-age=60",
    },
  });
}

export async function POST(request: Request) {
  const admin = await requireAdminSession();
  if (!admin) {
    return NextResponse.json({ error: "需要管理员登录" }, { status: 401 });
  }
  const parsed = await readJsonBodyCapped(request, 1_500_000);
  if (parsed.tooLarge) {
    return NextResponse.json({ error: "示例图太大，请换一张小一点的图" }, { status: 413 });
  }
  const body = (parsed.body ?? null) as Record<string, unknown> | null;
  const kind = body?.kind;
  if (!isLeaderboardExampleKind(kind)) {
    return NextResponse.json({ error: "示例图类型不对" }, { status: 400 });
  }
  if (!saveLeaderboardExample(kind, body?.imageData)) {
    return NextResponse.json(
      { error: "示例图读不出来，请上传 jpg 或 png" },
      { status: 400 },
    );
  }
  return NextResponse.json({ ok: true, ...leaderboardExampleStatus() });
}
