"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import {
  BookOpenText,
  BookUp,
  Menu,
  MessageSquareText,
  Search,
  Wrench,
  X,
} from "lucide-react";
import { AccountButton, useAuth } from "@/components/auth-provider";
import { useCommandPalette } from "@/components/layout/command-palette";
import { AppMark } from "@/components/ui/app-mark";
import { useShortcutLabel } from "@/lib/use-shortcut-label";
import { cn } from "@/lib/cn";

export function AppHeader() {
  const pathname = usePathname();
  const { user } = useAuth();
  const { open: openSearch } = useCommandPalette();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const shortcutLabel = useShortcutLabel();

  const navItems = [
    { href: "/", label: "档案库", active: pathname === "/", icon: BookOpenText, show: true },
    {
      href: "/library/import",
      label: "上传书籍",
      active: pathname.startsWith("/library/import"),
      icon: BookUp,
      show: Boolean(user),
    },
    {
      href: "/maintenance",
      label: "维护中心",
      active: pathname.startsWith("/maintenance"),
      icon: Wrench,
      show: Boolean(user),
    },
    {
      href: "/feedback",
      label: "反馈",
      active: pathname.startsWith("/feedback"),
      icon: MessageSquareText,
      show: Boolean(user),
    },
  ].filter((item) => item.show);

  return (
    <header className="sticky top-0 z-30 material-bar hairline-b">
      <div className="mx-auto flex h-13 max-w-7xl items-center gap-3 px-4 sm:px-6">
        <Link
          href="/"
          aria-label="谜案经纬首页"
          className="group flex shrink-0 items-center gap-2.5"
        >
          <AppMark
            size={30}
            className="transition-transform duration-300 ease-spring group-hover:scale-[1.06] group-active:scale-95"
          />
          <div className="leading-none">
            <span className="block font-display text-[15px] font-semibold text-ink">
              谜案经纬
            </span>
            <span className="mt-[3px] hidden sm:block text-[10px] font-medium text-ink-subtle">
              Mystery Atlas
            </span>
          </div>
        </Link>

        <nav
          className="ml-3 hidden md:flex items-center gap-0.5"
          aria-label="主导航"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={item.active ? "page" : undefined}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] transition-colors duration-200",
                  item.active
                    ? "bg-ink/[0.07] text-ink font-medium"
                    : "text-ink-muted hover:text-ink",
                )}
              >
                <Icon size={14} className={item.active ? "text-teal-archive" : ""} />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="flex-1" />

        <button
          type="button"
          onClick={openSearch}
          aria-label="搜索全部档案"
          className="group flex h-8 items-center gap-2 rounded-full bg-ink/[0.06] px-2.5 sm:pl-3 sm:pr-1.5 text-[13px] text-ink-subtle transition-[background-color,transform] duration-200 hover:bg-ink/[0.09] hover:text-ink-muted active:scale-[0.98] cursor-pointer"
        >
          <Search size={14} strokeWidth={2.2} className="shrink-0" />
          <span className="hidden sm:inline truncate max-w-44">
            搜索作品、人物、章节
          </span>
          <kbd className="hidden lg:inline-flex h-5 items-center rounded-full bg-surface px-2 text-[11px] font-medium text-ink-subtle shadow-2xs">
            {shortcutLabel}
          </kbd>
        </button>

        <AccountButton />

        <button
          type="button"
          onClick={() => setMobileMenuOpen((prev) => !prev)}
          aria-label={mobileMenuOpen ? "关闭导航菜单" : "打开导航菜单"}
          className="inline-flex md:hidden h-8 w-8 items-center justify-center rounded-full bg-ink/[0.06] text-ink-muted transition-colors hover:bg-ink/[0.1] hover:text-ink cursor-pointer"
        >
          {mobileMenuOpen ? <X size={16} /> : <Menu size={16} />}
        </button>
      </div>

      {mobileMenuOpen && (
        <div className="hairline-b px-4 pb-3 pt-1 md:hidden animate-rise">
          <nav className="flex flex-col gap-0.5" aria-label="移动端导航">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileMenuOpen(false)}
                  className={cn(
                    "flex items-center gap-3 rounded-xl px-3 py-2.5 text-[15px]",
                    item.active
                      ? "bg-ink/[0.06] text-ink font-medium"
                      : "text-ink hover:bg-ink/[0.04]",
                  )}
                >
                  <Icon size={17} className={item.active ? "text-teal-archive" : "text-ink-muted"} />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>
      )}
    </header>
  );
}
