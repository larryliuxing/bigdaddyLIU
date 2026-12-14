import { NextResponse } from "next/server";
import { getAdminSession, getMemberSession } from "@/lib/auth";
import {
  getMemberBalance,
  listMemberBalances,
  setMemberBalanceNote,
  settleMemberBalance,
} from "@/lib/db";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const member = await getMemberSession();
  const admin = await getAdminSession();
  const scope = new URL(request.url).searchParams.get("scope");

  if (scope === "all") {
    if (!admin) {
      return NextResponse.json({ error: "需要管理员登录" }, { status: 401 });
    }
    return NextResponse.json({ balances: listMemberBalances() });
  }

  if (!member) {
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  }
  const balance = getMemberBalance(member.id);
  if (!balance) {
    return NextResponse.json({ error: "成员不存在" }, { status: 404 });
  }
  return NextResponse.json({ balance });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (String(body?.action ?? "") === "note") {
    const member = await getMemberSession();
    if (!member) {
      return NextResponse.json({ error: "请先登录" }, { status: 401 });
    }
    try {
      setMemberBalanceNote(member.id, body?.note, body?.account);
      const balance = getMemberBalance(member.id);
      return NextResponse.json({ ok: true, balance });
    } catch (error) {
      const message = error instanceof Error ? error.message : "保存失败";
      return NextResponse.json({ error: message }, { status: 400 });
    }
  }

  const admin = await getAdminSession();
  if (!admin) {
    return NextResponse.json({ error: "需要管理员登录" }, { status: 401 });
  }
  const memberId = Number(body?.memberId);
  if (!(memberId > 0)) {
    return NextResponse.json({ error: "请选择成员" }, { status: 400 });
  }
  try {
    settleMemberBalance(memberId, admin.username);
    return NextResponse.json({ ok: true, balances: listMemberBalances() });
  } catch (error) {
    const message = error instanceof Error ? error.message : "结算失败";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
