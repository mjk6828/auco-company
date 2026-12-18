import type { Metadata } from "next";
import { Jua, Noto_Sans_KR } from "next/font/google";
import "./globals.css";

const jua = Jua({ variable: "--font-jua", weight: "400", subsets: ["latin"] });
const body = Noto_Sans_KR({ variable: "--font-body", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "auco-company",
  description: "AI 직원들이 실제로 일하는 귀여운 가상 사무실",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ko" className={`${jua.variable} ${body.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col font-sans">{children}</body>
    </html>
  );
}
