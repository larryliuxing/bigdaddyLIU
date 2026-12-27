import { NextResponse } from "next/server";
import { requireMemberSession } from "@/lib/auth";
import { getPublicAuctionSession, placeBid } from "@/lib/db";
import { anonymousBidderLabel } from "@/lib/auction/bidderPrivacy";
import { buildRoomState } from "@/lib/auction/room";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const member = await requireMemberSession();
  if (!member) {
    return NextResponse.json({ error: "请先选择身份登录" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const amount = Number(body?.amount);
  const itemId = Number(body?.itemId);

  if (!(amount > 0)) {
    return NextResponse.json({ error: "请输入有效出价" }, { status: 400 });
  }
  if (!(itemId > 0)) {
    return NextResponse.json({ error: "请选择拍品" }, { status: 400 });
  }

  const session = getPublicAuctionSession();
  if (!session || session.status !== "live") {
    return NextResponse.json({ error: "暂无进行中的拍卖" }, { status: 400 });
  }

  try {
    const result = placeBid({
      sessionId: session.id,
      itemId,
      memberId: member.id,
      amount,
    });
    // Lite room: no base64 images — client merges cached images for instant UI.
    return NextResponse.json({
      bid: {
        ...result.bid,
        memberName: anonymousBidderLabel(true),
      },
      item: {
        ...result.item,
        leadingBidderName: result.item.leadingBidderId
          ? anonymousBidderLabel(result.item.leadingBidderId === member.id)
          : null,
        winnerName: result.item.winnerMemberId
          ? anonymousBidderLabel(result.item.winnerMemberId === member.id)
          : result.item.winnerName,
      },
      room: buildRoomState(session.id, {
        lite: true,
        viewerMemberId: member.id,
      }),
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "出价失败",
        room: buildRoomState(session.id, {
          lite: true,
          viewerMemberId: member.id,
        }),
      },
      { status: 400 },
    );
  }
}
