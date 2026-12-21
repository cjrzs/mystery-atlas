import type { Metadata } from "next";
import { AuthProvider } from "@/components/auth-provider";
import { CommandPaletteProvider } from "@/components/layout/command-palette";
import { ToastProvider } from "@/components/ui/toast";
import "./globals.css";

export const metadata: Metadata = {
  title: "谜案经纬 · Mystery Atlas",
  description: "以人物、案件、线索与推论为核心的推理小说结构化档案库。",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body className="min-h-screen bg-paper text-ink antialiased">
        <AuthProvider>
          <ToastProvider>
            <CommandPaletteProvider>{children}</CommandPaletteProvider>
          </ToastProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
