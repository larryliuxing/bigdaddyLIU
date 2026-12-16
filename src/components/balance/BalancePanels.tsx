"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type {
  MemberBalance,
  MemberBalanceLedgerEntry,
  MemberBalanceSession,
} from "@/lib/types";
import { filterBalancesByQuery, formatBalanceAmount } from "@/lib/balance";
import {
  BALANCE_NOTE_HOLD,
  BALANCE_NOTE_HOLD_LABEL,
  BALANCE_NOTE_TRANSFER,
  BALANCE_NOTE_TRANSFER_LABEL,
  BALANCE_NOTE_UNSET,
  BALANCE_NOTE_UNSET_LABEL,
  adminBalanceNoteText,
  type BalancePayoutNoteKind,
} from "@/lib/balance/payoutNote";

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

function ledgerAmount(amount: number) {
  const text = formatBalanceAmount(amount);
  return amount > 0 ? `+${text}` : text;
}

export function MemberBalancePanel({
  initialBalance,
  ledger,
}: {
  initialBalance: MemberBalance;
  ledger: MemberBalanceLedgerEntry[];
}) {
  const router = useRouter();
  const [balance, setBalance] = useState(initialBalance);
  const [openId, setOpenId] = useState<string | null>(null);
  const [note, setNote] = useState<BalancePayoutNoteKind>(
    initialBalance.payoutNote,
  );
  const [account, setAccount] = useState(initialBalance.payoutAccount ?? "");
  const [savingNote, setSavingNote] = useState(false);
  const [noteError, setNoteError] = useState("");
  const [noteMessage, setNoteMessage] = useState("");

  async function saveNote() {
    setNoteError("");
    setNoteMessage("");
    if (note === BALANCE_NOTE_TRANSFER && !account.trim()) {
      setNoteError("请填写支付宝账号或微信");
      return;
    }
    setSavingNote(true);
    try {
      const res = await fetch("/api/balance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "note",
          note,
          account: note === BALANCE_NOTE_TRANSFER ? account : "",
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setNoteError(typeof data.error === "string" ? data.error : "保存失败");
        return;
      }
      if (data.balance) {
        setBalance(data.balance);
        setNote(data.balance.payoutNote);
        setAccount(data.balance.payoutAccount ?? "");
      }
      setNoteMessage("备注已保存，管理员结算时能看到");
    } catch {
      setNoteError("网络错误");
    } finally {
      setSavingNote(false);
    }
  }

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
          分红转入、拍卖抵扣和结清都记在下面。点分红可以看分到的装备。以前的拍卖不计入。
        </p>
        <fieldset className="mt-5 rounded-2xl border border-[var(--border-soft)] bg-[rgba(18,22,34,0.95)] px-4 py-3">
          <legend className="px-1 text-sm font-medium">给管理员的备注</legend>
          <div className="mt-2 space-y-2 text-sm">
            {(
              [
                [BALANCE_NOTE_HOLD, BALANCE_NOTE_HOLD_LABEL],
                [BALANCE_NOTE_TRANSFER, BALANCE_NOTE_TRANSFER_LABEL],
                [BALANCE_NOTE_UNSET, BALANCE_NOTE_UNSET_LABEL],
              ] as const
            ).map(([id, label]) => (
              <label key={id} className="flex items-start gap-2">
                <input
                  type="radio"
                  name="balance-note"
                  value={id}
                  className="mt-1"
                  checked={note === id}
                  onChange={() => {
                    setNote(id);
                    setNoteError("");
                    setNoteMessage("");
                  }}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
          {note === BALANCE_NOTE_TRANSFER ? (
            <input
              className="field mt-3 !py-2 text-sm"
              value={account}
              onChange={(event) => setAccount(event.target.value)}
              placeholder="支付宝账号或微信"
              aria-label="支付宝账号或微信"
              autoComplete="off"
              maxLength={40}
            />
          ) : null}
          <div className="mt-3 flex items-center gap-3">
            <button
              type="button"
              className="btn-primary !w-auto px-4"
              disabled={savingNote}
              onClick={() => void saveNote()}
            >
              {savingNote ? "保存中…" : "保存备注"}
            </button>
            {noteError ? (
              <p className="text-sm text-[var(--accent-crimson)]">{noteError}</p>
            ) : noteMessage ? (
              <p className="text-sm text-emerald-400">{noteMessage}</p>
            ) : null}
          </div>
        </fieldset>
        {ledger.length === 0 ? (
          <p className="mt-6 text-sm text-[var(--text-muted)]">
            还没有余额记录。
          </p>
        ) : (
          <ul className={scrollClass}>
            {ledger.map((entry) => {
              const open = openId === entry.id;
              const expandable = entry.items.length > 0;
              return (
                <li key={entry.id}>
                  <button
                    type="button"
                    className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-3 text-left hover:bg-[#1a2130]"
                    onClick={() => {
                      if (!expandable) return;
                      setOpenId(open ? null : entry.id);
                    }}
                  >
                    <span className="min-w-0">
                      <span className="block text-xs text-[var(--text-muted)]">
                        {entry.label}
                      </span>
                      <span className="mt-0.5 block text-sm font-medium">
                        {entry.title}
                      </span>
                      {entry.detail ? (
                        <span className="mt-0.5 block truncate text-xs text-[var(--text-muted)]">
                          {entry.detail}
                        </span>
                      ) : null}
                    </span>
                    <span
                      className={`shrink-0 text-sm font-semibold tabular-nums ${
                        entry.amount > 0
                          ? "text-[var(--accent-gold)]"
                          : "text-[var(--text-primary)]"
                      }`}
                    >
                      {ledgerAmount(entry.amount)}
                    </span>
                  </button>
                  {open && expandable ? (
                    <div className="px-3 pb-3">
                      <ItemLines
                        sessionId={Number(entry.id.replace("div:", "")) || 0}
                        items={entry.items}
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

function owingBalances(balances: MemberBalance[]) {
  return balances.filter(
    (balance) => balance.sessions.length > 0 && balance.amount >= 0.005,
  );
}

export function AdminBalancePanel({
  initialBalances,
}: {
  initialBalances: MemberBalance[];
}) {
  const router = useRouter();
  const [balances, setBalances] = useState(initialBalances);
  const [query, setQuery] = useState("");
  const [openMemberId, setOpenMemberId] = useState<number | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const owing = useMemo(() => owingBalances(balances), [balances]);
  const visible = useMemo(
    () => filterBalancesByQuery(owing, query),
    [owing, query],
  );

  async function settle(person: MemberBalance) {
    if (person.amount < 0.005) return;
    if (
      !window.confirm(
        `确认把「${person.memberName}」的余额 ${formatBalanceAmount(person.amount)} 结清？\n\n确认后这个人累计的未结分红清零。之后新的拍卖会再往上加。`,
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
      setOpenMemberId(null);
      setMessage(`「${person.memberName}」已结清，余额已清零`);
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
        <div className="mb-3 flex items-center justify-between gap-3">
          <h1 className="text-2xl font-bold">分红余额</h1>
          <span className="text-xs text-[var(--text-muted)]">
            {query.trim()
              ? `${visible.length} / ${owing.length} 人`
              : `${owing.length} 人`}
          </span>
        </div>
        <p className="text-sm text-[var(--text-muted)]">
          按人累计。好几天没来领的，余额会加在同一个人身上。搜名字找到人，转完账点结清。点名字可以看是哪几场攒的。
        </p>
        <input
          className="field mt-3 !py-2 text-sm"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜索名字"
          aria-label="搜索名字"
          autoComplete="off"
        />
        {error ? (
          <p className="mt-3 text-sm text-[var(--accent-crimson)]">{error}</p>
        ) : null}
        {message ? (
          <p className="mt-3 text-sm text-emerald-400">{message}</p>
        ) : null}
        {owing.length === 0 ? (
          <p className="mt-6 text-sm text-[var(--text-muted)]">
            还没有未结的分红。从现在开始，算完的拍卖才会出现在这里。
          </p>
        ) : visible.length === 0 ? (
          <p className="mt-6 text-sm text-[var(--text-muted)]">
            没有叫这个名字的未结余额
          </p>
        ) : (
          <ul className={scrollClass}>
            {visible.map((person) => {
              const open = openMemberId === person.memberId;
              return (
                <li key={person.memberId} className="rounded-xl px-2 py-2">
                  <div className="flex items-center justify-between gap-3">
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left"
                      onClick={() =>
                        setOpenMemberId(open ? null : person.memberId)
                      }
                    >
                      <p className="truncate text-sm font-medium">
                        {person.memberName}
                        {person.status === "exited" ? (
                          <span className="ml-2 text-xs text-[var(--text-muted)]">
                            已清退
                          </span>
                        ) : null}
                      </p>
                      <p className="text-sm font-semibold tabular-nums text-[var(--accent-gold)]">
                        {formatBalanceAmount(person.amount)}
                      </p>
                      <p className="mt-0.5 text-xs leading-snug text-[var(--text-muted)]">
                        {adminBalanceNoteText(
                          person.payoutNote,
                          person.payoutAccount,
                        )}
                      </p>
                    </button>
                    <button
                      type="button"
                      className="shrink-0 rounded-lg bg-[#e23d4a] px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-40"
                      disabled={
                        person.amount < 0.005 || busyId === person.memberId
                      }
                      onClick={() => void settle(person)}
                    >
                      {busyId === person.memberId ? "结清中…" : "结清"}
                    </button>
                  </div>
                  {open ? (
                    <ul className="mt-2 space-y-2 border-t border-[var(--border-soft)] pt-2">
                      {person.sessions.map((session) => (
                        <li key={session.sessionId} className="px-1">
                          <div className="flex items-center justify-between gap-3 text-xs">
                            <span className="min-w-0 truncate text-[var(--text-muted)]">
                              {session.label}
                            </span>
                            <span className="shrink-0 tabular-nums">
                              {formatBalanceAmount(session.amount)}
                            </span>
                          </div>
                          <ItemLines
                            sessionId={session.sessionId}
                            items={session.items}
                          />
                        </li>
                      ))}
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
