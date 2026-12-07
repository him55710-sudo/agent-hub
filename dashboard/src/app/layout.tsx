import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "autoss · 팀 워크스페이스",
  icons: { icon: "/brand/autoss.webp" },
  description:
    "라운드테이블 실시간 관제, 통합 명령 발송, 오너 4게이트 승인 큐, Windows Codex 러너 모니터",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#ffffff",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko" className="h-full">
      <body className="h-full font-sans">{children}</body>
    </html>
  );
}
