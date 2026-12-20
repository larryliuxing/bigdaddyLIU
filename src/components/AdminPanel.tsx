"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { AdminMember } from "@/lib/types";
import { logoutAndRedirect } from "@/lib/nav";

export function AdminPanel({
  initialMembers,
  adminName,
}: {
  initialMembers: AdminMember[];
  adminName: string;
}) {
  const router = useRouter();
  const [members, setMembers] = useState(initialMembers);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [query, setQuery] = useState("");
  const [grantingId, setGrantingId] = useState<number | null>(null);

  const needle = query.trim();
  const matches = (member: AdminMember) =>
    !needle ||
    member.name.includes(needle) ||
    (member.loginIp ?? "").includes(needle);
  const activeMembers = members.filter(
    (m) => m.status !== "exited" && matches(m),
  );
  const clearedMembers = members.filter(
    (m) => m.status === "exited" && matches(m),
  );
  const activeCount = members.filter((m) => m.status !== "exited").length;
  const clearedCount = members.length - activeCount;

  async function refresh() {
    const res = await fetch("/api/admin/members");
    if (!res.ok) return;
    const data = await res.json();
    setMembers(data.members);
  }

  async function logout() {
    await logoutAndRedirect("admin", router);
  }

  async function addMember(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setMessage("");
    setLoading(true);
    try {
      const res = await fetch("/api/admin/members", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "添加失败");
        return;
      }
      setName("");
      setMessage("成员已添加");
      await refresh();
    } catch {
      setError("网络错误");
    } finally {
      setLoading(false);
    }
  }

  async function resetPassword(id: number) {
    if (!window.confirm("确认重置该成员密码？重置后需重新设置。")) return;
    const res = await fetch("/api/admin/members", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, action: "resetPassword" }),
    });
    if (!res.ok) {
      const data = await res.json();
      setError(data.error || "重置失败");
      return;
    }
    setMessage("密码已重置");
    await refresh();
  }

  async function clearMember(id: number, memberName: string) {
    if (
      !window.confirm(
        `确认清退「${memberName}」？仅保留历史拍卖/分红记录；账号、登录、排行榜等都会去掉。`,
      )
    ) {
      return;
    }
    setError("");
    setMessage("");
    try {
      const res = await fetch(`/api/admin/members?id=${id}`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(
          typeof data.error === "string" ? data.error : "标记清退失败",
        );
        return;
      }
      setMessage(`成员「${memberName}」已清退`);
      await refresh();
    } catch {
      setError("网络错误，标记清退失败");
    }
  }

  function startRename(id: number, memberName: string) {
    setError("");
    setMessage("");
    setRenamingId(id);
    setRenameValue(memberName);
  }

  function cancelRename() {
    setRenamingId(null);
    setRenameValue("");
  }

  async function saveRename(id: number, oldName: string) {
    const next = renameValue.trim();
    if (!next) {
      setError("请输入新名字");
      return;
    }
    if (next === oldName) {
      cancelRename();
      return;
    }
    if (
      !window.confirm(
        `确认把「${oldName}」改成「${next}」？排行榜、分红公示、拍卖成交记录和 BOSS 聊天里的名字会一起更新。`,
      )
    ) {
      return;
    }
    setError("");
    setMessage("");
    setRenaming(true);
    try {
      const res = await fetch("/api/admin/members", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action: "rename", name: next }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data.error === "string" ? data.error : "改名失败");
        return;
      }
      setMessage(`「${oldName}」已改名为「${next}」`);
      cancelRename();
      await refresh();
    } catch {
      setError("网络错误，改名失败");
    } finally {
      setRenaming(false);
    }
  }

  async function setBossTimerAdmin(
    id: number,
    memberName: string,
    enabled: boolean,
  ) {
    setError("");
    setMessage("");
    setGrantingId(id);
    try {
      const res = await fetch("/api/admin/members", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action: "bossTimerAdmin", enabled }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(
          typeof data.error === "string" ? data.error : "权限设置失败",
        );
        return;
      }
      setMessage(
        enabled
          ? `「${memberName}」已设为 BOSS 时间表管理员`
          : `已取消「${memberName}」的 BOSS 时间表管理员`,
      );
      await refresh();
    } catch {
      setError("网络错误，权限设置失败");
    } finally {
      setGrantingId(null);
    }
  }

  async function restoreMember(id: number, memberName: string) {
    setError("");
    setMessage("");
    const res = await fetch("/api/admin/members", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, action: "restore" }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(typeof data.error === "string" ? data.error : "恢复失败");
      return;
    }
    setMessage(`成员「${memberName}」已恢复在盟`);
    await refresh();
  }

  return (
    <div className="app-shell">
      <div className="app-frame" style={{ width: "min(100%, 720px)" }}>
        <header className="animate-fade-up">
          <div>
            <p className="text-sm text-[var(--text-muted)]">后台管理</p>
            <h1 className="mt-1 text-2xl font-bold">成员账户</h1>
            <p className="mt-1 text-sm text-[var(--text-muted)]">
              管理员：{adminName} · 成员账户、拍卖物品、BOSS、排行榜
              均仅可在此后台管理。游戏内改名后可在下方改注册名。战盟基金在「战盟基金」页按转入、转出记账。
            </p>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-ghost whitespace-nowrap text-sm"
              onClick={() => router.push("/auction/manage")}
            >
              拍卖物品
            </button>
            <button
              type="button"
              className="btn-ghost whitespace-nowrap text-sm"
              onClick={() => router.push("/admin/boss")}
            >
              BOSS 设置
            </button>
            <button
              type="button"
              className="btn-ghost whitespace-nowrap text-sm"
              onClick={() => router.push("/admin/leaderboard")}
            >
              排行榜设置
            </button>
            <button
              type="button"
              className="btn-ghost whitespace-nowrap text-sm"
              onClick={() => router.push("/admin/balances")}
            >
              分红余额
            </button>
            <button
              type="button"
              className="btn-ghost whitespace-nowrap text-sm"
              onClick={() => router.push("/fund")}
            >
              战盟基金
            </button>
            <button
              type="button"
              className="btn-ghost whitespace-nowrap text-sm"
              onClick={() => router.push("/home")}
            >
              成员首页
            </button>
            <button
              type="button"
              className="btn-ghost whitespace-nowrap text-sm"
              onClick={() => router.push("/?switch=1")}
            >
              切换身份
            </button>
            <button type="button" className="btn-ghost whitespace-nowrap text-sm" onClick={logout}>
              退出
            </button>
          </div>
        </header>

        <section className="animate-fade-up-delay mt-8 space-y-3 rounded-2xl border border-[var(--border-soft)] bg-[rgba(21,25,37,0.9)] p-4">
          <form onSubmit={addMember} className="space-y-3">
            <h2 className="text-sm font-medium text-[var(--text-muted)]">
              添加成员
            </h2>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                className="field"
                placeholder="成员昵称"
                maxLength={24}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <button
                type="submit"
                className="btn-primary sm:max-w-[120px]"
                disabled={loading}
              >
                {loading ? "..." : "添加"}
              </button>
            </div>
          </form>
          <label className="block text-sm text-[var(--text-muted)]">
            搜索成员
            <input
              className="field mt-2"
              placeholder="输入名字或登录 IP，在盟和已清退都会筛"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          {error && <p className="text-sm text-[var(--accent-crimson)]">{error}</p>}
          {message && <p className="text-sm text-emerald-400">{message}</p>}
        </section>

        <section className="animate-fade-up-delay-2 mt-6 overflow-hidden rounded-2xl border border-[var(--border-soft)] bg-[rgba(21,25,37,0.9)]">
          <div className="border-b border-[var(--border-soft)] px-4 py-3 text-sm text-[var(--text-muted)]">
            在盟 {activeCount} 人
            {needle ? ` · 匹配 ${activeMembers.length} 人` : ""}
          </div>
          <ul className="divide-y divide-[var(--border-soft)]">
            {activeMembers.map((member) => (
                <li
                  key={member.id}
                  className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 flex-1">
                    {renamingId === member.id ? (
                      <form
                        className="flex flex-col gap-2 sm:flex-row sm:items-center"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void saveRename(member.id, member.name);
                        }}
                      >
                        <input
                          className="field"
                          value={renameValue}
                          maxLength={24}
                          autoFocus
                          aria-label={`给 ${member.name} 改名`}
                          onChange={(e) => setRenameValue(e.target.value)}
                        />
                        <div className="flex gap-2">
                          <button
                            type="submit"
                            className="btn-primary sm:w-auto sm:px-4"
                            disabled={renaming}
                          >
                            {renaming ? "..." : "保存"}
                          </button>
                          <button
                            type="button"
                            className="btn-ghost whitespace-nowrap text-sm"
                            onClick={cancelRename}
                            disabled={renaming}
                          >
                            取消
                          </button>
                        </div>
                      </form>
                    ) : (
                      <>
                        <p className="font-medium">{member.name}</p>
                        <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                          {member.loginIp
                            ? `登录 IP ${member.loginIp}`
                            : "登录 IP 尚未记录"}
                        </p>
                        {(member.sameLoginNames?.length ?? 0) > 0 && (
                          <p className="mt-0.5 text-xs text-[var(--accent-crimson)]">
                            和{member.sameLoginNames.join("、")}的登录IP相同
                          </p>
                        )}
                        <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                          {member.hasPassword ? "已设密码" : "未设密码"}
                          {member.bossTimerAdmin ? " · BOSS时间表管理员" : ""}
                        </p>
                      </>
                    )}
                  </div>
                  {renamingId !== member.id && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        aria-pressed={member.bossTimerAdmin}
                        className="btn-ghost whitespace-nowrap text-sm"
                        style={
                          member.bossTimerAdmin
                            ? {
                                borderColor: "#e3c56a",
                                color: "#2a1c08",
                                background:
                                  "linear-gradient(180deg, #ffe7a8, #e3c56a 55%, #a8842a)",
                              }
                            : undefined
                        }
                        disabled={grantingId === member.id}
                        onClick={() =>
                          void setBossTimerAdmin(
                            member.id,
                            member.name,
                            !member.bossTimerAdmin,
                          )
                        }
                      >
                        {member.bossTimerAdmin
                          ? "取消BOSS表管理员"
                          : "设为BOSS表管理员"}
                      </button>
                      <button
                        type="button"
                        className="btn-ghost whitespace-nowrap text-sm"
                        onClick={() => startRename(member.id, member.name)}
                      >
                        改名
                      </button>
                      <button
                        type="button"
                        className="btn-ghost whitespace-nowrap text-sm"
                        onClick={() => resetPassword(member.id)}
                      >
                        重置密码
                      </button>
                      <button
                        type="button"
                        className="btn-ghost text-sm text-[var(--accent-crimson)]"
                        onClick={() => clearMember(member.id, member.name)}
                      >
                        清退
                      </button>
                    </div>
                  )}
                </li>
              ))}
            {activeMembers.length === 0 && (
              <li className="px-4 py-6 text-sm text-[var(--text-muted)]">
                {needle ? "没有匹配的在盟成员" : "暂无在盟成员"}
              </li>
            )}
          </ul>
        </section>

        {(needle ? clearedMembers.length > 0 : clearedCount > 0) && (
          <section className="animate-fade-up-delay-2 mt-4 overflow-hidden rounded-2xl border border-[var(--border-soft)] bg-[rgba(21,25,37,0.9)]">
            <div className="border-b border-[var(--border-soft)] px-4 py-3 text-sm text-[var(--text-muted)]">
              已清退 {clearedCount} 人 · 仅保留历史记录，无账号
              {needle ? ` · 匹配 ${clearedMembers.length} 人` : ""}
            </div>
            <ul className="divide-y divide-[var(--border-soft)]">
              {clearedMembers.map((member) => (
                  <li
                    key={member.id}
                    className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1">
                      {renamingId === member.id ? (
                        <form
                          className="flex flex-col gap-2 sm:flex-row sm:items-center"
                          onSubmit={(e) => {
                            e.preventDefault();
                            void saveRename(member.id, member.name);
                          }}
                        >
                          <input
                            className="field"
                            value={renameValue}
                            maxLength={24}
                            autoFocus
                            aria-label={`给 ${member.name} 改名`}
                            onChange={(e) => setRenameValue(e.target.value)}
                          />
                          <div className="flex gap-2">
                            <button
                              type="submit"
                              className="btn-primary sm:w-auto sm:px-4"
                              disabled={renaming}
                            >
                              {renaming ? "..." : "保存"}
                            </button>
                            <button
                              type="button"
                              className="btn-ghost whitespace-nowrap text-sm"
                              onClick={cancelRename}
                              disabled={renaming}
                            >
                              取消
                            </button>
                          </div>
                        </form>
                      ) : (
                        <>
                          <p className="font-medium text-[var(--text-muted)]">
                            {member.name}
                          </p>
                          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                            {member.loginIp
                              ? `登录 IP ${member.loginIp}`
                              : "登录 IP 尚未记录"}
                          </p>
                          <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                            已清退
                            {member.exitedAt
                              ? ` · ${member.exitedAt.slice(0, 10)}`
                              : ""}
                          </p>
                        </>
                      )}
                    </div>
                    {renamingId !== member.id && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          className="btn-ghost whitespace-nowrap text-sm"
                          onClick={() => startRename(member.id, member.name)}
                        >
                          改名
                        </button>
                        <button
                          type="button"
                          className="btn-ghost whitespace-nowrap text-sm"
                          onClick={() => restoreMember(member.id, member.name)}
                        >
                          恢复在盟
                        </button>
                      </div>
                    )}
                  </li>
                ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
