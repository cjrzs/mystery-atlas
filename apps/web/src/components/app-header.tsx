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
import { cn } from "@/lib/cn";

export function AppHeader() {
  const pathname = usePathname();
  const { user } = useAuth();
  const { open: openSearch } = useCommandPalette();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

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
    <header className="sticky top-0 z-30 border-b border-line bg-surface/90 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-7xl items-center gap-3 px-4 sm:px-6">
        <Link
          href="/"
          aria-label="谜案经纬首页"
          className="group flex shrink-0 items-center gap-2.5"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-teal-archive/25 bg-teal-archive text-white shadow-xs transition-transform group-hover:scale-[1.03]">
            <BookOpenText size={16} />
          </span>
          <div className="leading-none">
            <span className="block font-serif text-[16px] font-bold tracking-tight text-ink">
              谜案经纬
            </span>
            <span className="mt-0.5 hidden sm:block font-mono text-[9px] uppercase tracking-[0.22em] text-ink-subtle">
              Mystery Atlas
            </span>
          </div>
        </Link>

        <nav
          className="ml-2 hidden md:flex items-center gap-1"
          aria-label="主导航"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
                  item.active
                    ? "bg-paper-muted text-ink font-semibold"
                    : "text-ink-muted hover:bg-paper-muted/60 hover:text-ink",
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
          className="flex h-8.5 items-center gap-2 rounded-lg border border-line bg-paper/75 px-2.5 sm:px-3 text-xs text-ink-muted transition-colors hover:border-line-strong hover:bg-surface hover:text-ink cursor-pointer"
        >
          <Search size={14} className="shrink-0 text-teal-archive" />
          <span className="hidden sm:inline truncate max-w-44">
            搜索作品、人物、章节…
          </span>
          <kbd className="hidden lg:inline-flex items-center rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-[10px] text-ink-subtle">
            Ctrl K
          </kbd>
        </button>

        <AccountButton />

        <button
          type="button"
          onClick={() => setMobileMenuOpen((prev) => !prev)}
          aria-label={mobileMenuOpen ? "关闭导航菜单" : "打开导航菜单"}
          className="inline-flex md:hidden h-8.5 w-8.5 items-center justify-center rounded-lg border border-line bg-surface text-ink-muted hover:bg-paper-muted hover:text-ink cursor-pointer"
        >
          {mobileMenuOpen ? <X size={16} /> : <Menu size={16} />}
        </button>
      </div>

      {mobileMenuOpen && (
        <div className="border-t border-line bg-surface px-4 py-3 md:hidden">
          <nav className="flex flex-col gap-1" aria-label="移动端导航">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileMenuOpen(false)}
                  className={cn(
                    "flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium",
                    item.active
                      ? "bg-teal-soft/70 text-teal-archive font-semibold"
                      : "text-ink hover:bg-paper-muted",
                  )}
                >
                  <Icon size={16} />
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
