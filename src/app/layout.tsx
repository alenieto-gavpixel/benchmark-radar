import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import { Geist, Geist_Mono } from "next/font/google";
import { getRequestLocale } from "@/i18n/server";
import { translate } from "@/i18n/messages";
import { I18nProvider } from "@/i18n/provider";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getRequestLocale();
  return {
    title: translate(locale, "brand"),
    description: "Benchmarks trazables basados en fuentes públicas",
  };
}

async function RequestLocaleProvider({ children }: { children: ReactNode }) {
  const locale = await getRequestLocale();
  return <I18nProvider initialLocale={locale}>{children}</I18nProvider>;
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">
        <Suspense fallback={<I18nProvider initialLocale="es">{children}</I18nProvider>}>
          <RequestLocaleProvider>{children}</RequestLocaleProvider>
        </Suspense>
      </body>
    </html>
  );
}
