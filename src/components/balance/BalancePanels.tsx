"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { MemberBalance, MemberBalanceSession } from "@/lib/types";
import { formatBalanceAmount } from "@/lib/balance";

const scrollClass =
  "mt-4 max-h-[28rem] space-y-2 overflow-y-scroll overscroll-contain rounded-2xl border border-[var(--border-soft)] bg-[rgba(18,22,34,0.95)] p-2";

function ItemLines({
  sessionId,
  items,
}: {
  sessionId: number;
  items: MemberBalanceSession["items"];
}) {
  return (
    <ul className="mt-2 space-y-1 border-t border-[var(--border-soft)] pt-2">
      {items.map((item, index) => (
        <li
          key={`${sessionId}-${index}`}
          className="flex items-center justify-between gap-3 text-xs text-[var(--text-muted)]"
        >
          <span className="min-w-0 truncate">{item.itemName}</span>
          <span className="shrink-0 tabular-nums">
            {formatBalanceAmount(item.shareAmount)}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function MemberBalancePanel({
  initialBalance,
}: {
  initialBalance: MemberBalance;
}) {
  const router = useRouter();
  const balance = initialBalance;
  const [openId, setOpenId] = useState<number | null>(null);

  return (
    <div className="app-shell">
      <div className="app-frame">
        <header className="mb-6 flex items-center justify-between gap-2">
          <button
            type="button"
            className="btn-ghost rounded-full px-3 text-sm"
            onClick={() => router.push("/home")}
          >
            返回导航
          </button>
        </header>
        <p className="text-[11px] uppercase tracking-[0.22em] text-[var(--accent-gold)]">
          My Balance
        </p>
        <h1 className="mt-1 text-2xl font-bold">我的余额</h1>
        <p className="mt-3 text-lg font-semibold">{balance.memberName}</p>
        <p className="mt-1 text-3xl font-bold tabular-nums text-[var(--accent-gold)]">
          {formatBalanceAmount(balance.amount)}
        </p>
        <p className="mt-2 text-sm text-[var(--text-muted)]">
          按场次记。点一场看分到的装备。以前的拍卖不计入，从这次开始算。
        </p>
        {balance.sessions.length === 0 ? (
          <p className="mt-6 text-sm text-[var(--text-muted)]">
            还没有未结算的分红。
          </p>
        ) : (
          <ul className={scrollClass}>
            {balance.sessions.map((session) => {
              const open = openId === session.sessionId;
              return (
                <li key={session.sessionId}>
                  <button
                    type="button"
                    className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-3 text-left hover:bg-[#1a2130]"
                    onClick={() =>
                      setOpenId(open ? null : session.sessionId)
                    }
                  >
                    <span className="min-w-0 text-sm font-medium">
                      {session.label}
                    </span>
                    <span className="shrink-0 text-sm font-semibold tabular-nums text-[var(--accent-gold)]">
                      {formatBalanceAmount(session.amount)}
                    </span>
                  </button>
                  {open ? (
                    <div className="px-3 pb-3">
                      <ItemLines
                        sessionId={session.sessionId}
                        items={session.items}
                      />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

type SessionPerson = {
  memberId: number;
  memberName: string;
  status: "active" | "exited";
  sessionAmount: number;
  totalAmount: number;
  items: MemberBalanceSession["items"];
};

type SessionGroup = {
  sessionId: number;
  label: string;
  amount: number;
  people: SessionPerson[];
};

function groupBySession(balances: MemberBalance[]): SessionGroup[] {
  const groups = new Map<number, SessionGroup>();
  for (const balance of balances) {
    for (const session of balance.sessions) {
      let group = groups.get(session.sessionId);
      if (!group) {
        group = {
          sessionId: session.sessionId,
          label: session.label,
          amount: 0,
          people: [],
        };
        groups.set(session.sessionId, group);
      }
      group.amount =
        Math.round((group.amount + session.amount) * 100) / 100;
      group.people.push({
        memberId: balance.memberId,
        memberName: balance.memberName,
        status: balance.status,
        sessionAmount: session.amount,
        totalAmount: balance.amount,
        items: session.items,
      });
    }
  }
  for (const group of groups.values()) {
    group.people.sort(
      (a, b) =>
        b.sessionAmount - a.sessionAmount ||
        a.memberName.localeCompare(b.memberName, "zh"),
    );
  }
  return [...groups.values()].sort((a, b) => b.sessionId - a.sessionId);
}

export function AdminBalancePanel({
  initialBalances,
}: {
  initialBalances: MemberBalance[];
}) {
  const router = useRouter();
  const [balances, setBalances] = useState(initialBalances);
  const [openSessionId, setOpenSessionId] = useState<number | null>(null);
  const [openMemberId, setOpenMemberId] = useState<number | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const sessions = groupBySession(balances);

  async function settle(person: SessionPerson) {
    if (person.totalAmount < 0.005) return;
    if (
      !window.confirm(
        `确认把「${person.memberName}」的余额 ${formatBalanceAmount(person.totalAmount)} 标为已结算？\n\n确认后这个人未结的分红清零。之后新的拍卖会再往上加。`,
      )
    ) {
      return;
    }
    setBusyId(person.memberId);
    setError("");
    setMessage("");
    try {
      const res = await fetch("/api/balance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ memberId: person.memberId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data.error === "string" ? data.error : "结算失败");
        return;
      }
      setBalances(Array.isArray(data.balances) ? data.balances : balances);
      setMessage(`「${person.memberName}」已结算，余额已清零`);
    } catch {
      setError("网络错误");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="app-shell">
      <div className="app-frame" style={{ width: "min(100%, 720px)" }}>
        <header className="mb-6 flex items-center justify-between gap-2">
          <button
            type="button"
            className="btn-ghost rounded-full px-3 text-sm"
            onClick={() => router.push("/admin")}
          >
            返回后台
          </button>
        </header>
        <h1 className="text-2xl font-bold">分红余额</h1>
        <p className="mt-2 text-sm text-[var(--text-muted)]">
          按拍卖场次看这一场一共分了多少。点开看每个人的明细，转完账再点已结算。以前的场次不计入。
        </p>
        {error ? (
          <p className="mt-3 text-sm text-[var(--accent-crimson)]">{error}</p>
        ) : null}
        {message ? (
          <p className="mt-3 text-sm text-emerald-400">{message}</p>
        ) : null}
        {sessions.length === 0 ? (
          <p className="mt-6 text-sm text-[var(--text-muted)]">
            还没有新的分红。从现在开始，算完的拍卖才会出现在这里。
          </p>
        ) : (
          <ul className={scrollClass}>
            {sessions.map((session) => {
              const open = openSessionId === session.sessionId;
              return (
                <li key={session.sessionId} className="rounded-xl">
                  <button
                    type="button"
                    className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-3 text-left hover:bg-[#1a2130]"
                    onClick={() => {
                      setOpenSessionId(open ? null : session.sessionId);
                      setOpenMemberId(null);
                    }}
                  >
                    <span className="min-w-0 text-sm font-medium">
                      {session.label}
                    </span>
                    <span className="shrink-0 text-sm font-semibold tabular-nums text-[var(--accent-gold)]">
                      {formatBalanceAmount(session.amount)}
                    </span>
                  </button>
                  {open ? (
                    <ul className="space-y-2 px-3 pb-3">
                      {session.people.map((person) => {
                        const personOpen =
                          openMemberId === person.memberId;
                        return (
                          <li
                            key={person.memberId}
                            className="rounded-lg bg-[#121826] px-3 py-2"
                          >
                            <div className="flex items-center justify-between gap-3">
                              <button
                                type="button"
                                className="min-w-0 text-left"
                                onClick={() =>
                                  setOpenMemberId(
                                    personOpen ? null : person.memberId,
                                  )
                                }
                              >
                                <p className="text-sm font-medium">
                                  {person.memberName}
                                  {person.status === "exited" ? (
                                    <span className="ml-2 text-xs text-[var(--text-muted)]">
                                      已清退
                                    </span>
                                  ) : null}
                                </p>
                                <p className="text-xs tabular-nums text-[var(--accent-gold)]">
                                  {formatBalanceAmount(person.sessionAmount)}
                                </p>
                              </button>
                              <button
                                type="button"
                                className="rounded-lg bg-[#e23d4a] px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-40"
                                disabled={
                                  person.totalAmount < 0.005 ||
                                  busyId === person.memberId
                                }
                                onClick={() => void settle(person)}
                              >
                                {busyId === person.memberId
                                  ? "结算中…"
                                  : "已结算"}
                              </button>
                            </div>
                            {personOpen ? (
                              <ItemLines
                                sessionId={session.sessionId}
                                items={person.items}
                              />
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
