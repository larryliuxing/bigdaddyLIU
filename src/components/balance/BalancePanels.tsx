"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { MemberBalance, MemberBalanceSession } from "@/lib/types";
import { formatBalanceAmount } from "@/lib/balance";

function SessionList({ sessions }: { sessions: MemberBalanceSession[] }) {
  if (sessions.length === 0) {
    return (
      <p className="text-sm text-[var(--text-muted)]">
        还没有未结算的分红。
      </p>
    );
  }
  return (
    <ul className="space-y-3">
      {sessions.map((session) => (
        <li
          key={session.sessionId}
          className="rounded-xl border border-[var(--border-soft)] bg-[#121826] px-3 py-3"
        >
          <div className="flex items-start justify-between gap-3">
            <p className="text-sm font-medium">{session.label}</p>
            <p className="shrink-0 text-sm font-semibold tabular-nums text-[var(--accent-gold)]">
              {formatBalanceAmount(session.amount)}
            </p>
          </div>
          <ul className="mt-2 space-y-1">
            {session.items.map((item, index) => (
              <li
                key={`${session.sessionId}-${index}`}
                className="flex items-center justify-between gap-3 text-xs text-[var(--text-muted)]"
              >
                <span className="min-w-0 truncate">{item.itemName}</span>
                <span className="shrink-0 tabular-nums">
                  {formatBalanceAmount(item.shareAmount)}
                </span>
              </li>
            ))}
          </ul>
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
          {balance.sessions.length > 0
            ? "下面是还没结算的分红。管理员转账并点已结算后清零，之后的拍卖会再记上。"
            : "管理员转账并点已结算后，余额会清零，之后的拍卖会再记上。"}
        </p>
        <div className="mt-6">
          <SessionList sessions={balance.sessions} />
        </div>
      </div>
    </div>
  );
}

export function AdminBalancePanel({
  initialBalances,
}: {
  initialBalances: MemberBalance[];
}) {
  const router = useRouter();
  const [balances, setBalances] = useState(initialBalances);
  const [openId, setOpenId] = useState<number | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function settle(balance: MemberBalance) {
    if (balance.amount < 0.005) return;
    if (
      !window.confirm(
        `确认把「${balance.memberName}」的余额 ${formatBalanceAmount(balance.amount)} 标为已结算？\n\n确认后这个人未结的分红清零。之后新的拍卖会再往上加。`,
      )
    ) {
      return;
    }
    setBusyId(balance.memberId);
    setError("");
    setMessage("");
    try {
      const res = await fetch("/api/balance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ memberId: balance.memberId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data.error === "string" ? data.error : "结算失败");
        return;
      }
      setBalances(Array.isArray(data.balances) ? data.balances : balances);
      setMessage(`「${balance.memberName}」已结算，余额已清零`);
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
          拍卖算完分红后，每人的份额记在这里。转完账再点已结算，这个人的余额清零。
        </p>
        {error ? (
          <p className="mt-3 text-sm text-[var(--accent-crimson)]">{error}</p>
        ) : null}
        {message ? (
          <p className="mt-3 text-sm text-emerald-400">{message}</p>
        ) : null}
        <ul className="mt-6 divide-y divide-[var(--border-soft)] overflow-hidden rounded-2xl border border-[var(--border-soft)] bg-[rgba(18,22,34,0.95)]">
          {balances.map((balance) => {
            const open = openId === balance.memberId;
            const canSettle = balance.amount >= 0.005;
            return (
              <li key={balance.memberId} className="px-4 py-3">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <button
                    type="button"
                    className="min-w-0 text-left"
                    onClick={() =>
                      setOpenId(open ? null : balance.memberId)
                    }
                  >
                    <p className="font-medium">
                      {balance.memberName}
                      {balance.status === "exited" ? (
                        <span className="ml-2 text-xs text-[var(--text-muted)]">
                          已清退
                        </span>
                      ) : null}
                    </p>
                    <p className="mt-0.5 text-sm tabular-nums text-[var(--accent-gold)]">
                      {formatBalanceAmount(balance.amount)}
                    </p>
                  </button>
                  <button
                    type="button"
                    className="rounded-lg bg-[#e23d4a] px-3 py-2 text-sm font-semibold text-white disabled:opacity-40"
                    disabled={!canSettle || busyId === balance.memberId}
                    onClick={() => void settle(balance)}
                  >
                    {busyId === balance.memberId ? "结算中…" : "已结算"}
                  </button>
                </div>
                {open ? (
                  <div className="mt-3">
                    <SessionList sessions={balance.sessions} />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
