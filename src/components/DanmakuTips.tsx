"use client";

import { useEffect, useRef, useState } from "react";

const STORAGE_KEY = "guild-danmaku";
const CHANGE_EVENT = "guild-danmaku";

const TIPS = [
  "拍卖右上角的星，点一下这件就排到最上面",
  "拍卖没开拍也能先看拍品，开拍后才能出价",
  "拍卖进行中出价是匿名的，结束才显示名字",
  "最后一分钟出价，只给这一件再加 60 秒",
  "限价空着就是不限。出到限价后再出价会失败，改点骰子",
  "限价掷点跟这件的拍卖时间走，最后一分钟有新点数再加 60 秒",
  "我的余额可以给管理员留一句备注",
  "战盟基金转入要写来源，转出要写用途",
  "排行榜可以截图认名字，对上自己的角色",
  "已击杀和未刷新只有后台开了「BOSS时间表管理员」的人能点",
  "倒计时结束一直没人点，过一会儿会自动记成未刷新",
  "首页右上角的齿轮是管理员入口",
  "分红在拍卖页的「分红公示」里看",
  "弹幕太闹就点「弹幕关」，想看再点开",
  "一场里可以几件一起拍，别只盯着一件",
  "BOSS 表可以开音效，刷新的时候会响",
];

export function readDanmakuOn() {
  if (typeof window === "undefined") return true;
  return window.localStorage.getItem(STORAGE_KEY) !== "off";
}

export function writeDanmakuOn(on: boolean) {
  window.localStorage.setItem(STORAGE_KEY, on ? "on" : "off");
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function useDanmakuOn() {
  const [on, setOn] = useState(true);
  useEffect(() => {
    const sync = () => setOn(readDanmakuOn());
    sync();
    window.addEventListener(CHANGE_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(CHANGE_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  function toggle() {
    writeDanmakuOn(!readDanmakuOn());
  }
  return [on, toggle] as const;
}

export function DanmakuToggle({ className }: { className?: string }) {
  const [on, toggle] = useDanmakuOn();
  return (
    <button
      type="button"
      className={className}
      aria-pressed={on}
      title={on ? "关闭弹幕" : "打开弹幕"}
      onClick={toggle}
    >
      {on ? "弹幕开" : "弹幕关"}
    </button>
  );
}

/** One faint tip at a time. Clicks pass through. */
export function TipDanmaku() {
  const [on] = useDanmakuOn();
  const [tip, setTip] = useState<{ id: number; text: string; top: number } | null>(
    null,
  );
  const lastIndex = useRef(-1);

  useEffect(() => {
    if (!on) {
      setTip(null);
      return;
    }
    const spawn = () => {
      let index = Math.floor(Math.random() * TIPS.length);
      if (index === lastIndex.current) index = (index + 1) % TIPS.length;
      lastIndex.current = index;
      setTip({
        id: Date.now(),
        text: TIPS[index],
        top: 22 + Math.random() * 48,
      });
    };
    const first = window.setTimeout(spawn, 2800);
    const interval = window.setInterval(spawn, 18000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(interval);
    };
  }, [on]);

  if (!on || !tip) return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-30 overflow-hidden">
      <div
        key={tip.id}
        className="tip-danmaku"
        style={{ top: `${tip.top}%` }}
      >
        {tip.text}
      </div>
    </div>
  );
}
