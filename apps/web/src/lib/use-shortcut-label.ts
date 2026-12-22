"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => undefined;

function isApplePlatform() {
  if (typeof navigator === "undefined") return false;
  const platform =
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ??
    navigator.platform ??
    "";
  return /mac|iphone|ipad|ipod/i.test(platform);
}

/** 根据系统返回搜索快捷键标签：Apple 设备显示 ⌘K，其余显示 Ctrl K。 */
export function useShortcutLabel(key = "K") {
  const apple = useSyncExternalStore(subscribe, isApplePlatform, () => false);
  return apple ? `⌘${key}` : `Ctrl ${key}`;
}
