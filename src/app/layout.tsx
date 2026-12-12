import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import "./atelier/index.css";
import { DocumentBootstrap } from "@/components/layout/document-bootstrap";
import { DARK_THEME_COLOR, LIGHT_THEME_COLOR } from "@/lib/theme";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { selectMessages } from "@/i18n/message-scopes";
import { PwaProvider } from "@/components/layout/pwa-provider";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Navigation");
  return {
  title: "StudioFlow",
  description: t("tagline"),
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "StudioFlow", statusBarStyle: "default" },
  icons: {
    apple: "/icons/studioflow-180.png",
    icon: [
      {
        url: "/favicon-light.svg",
        media: "(prefers-color-scheme: light)",
        type: "image/svg+xml",
      },
      {
        url: "/favicon-dark.svg",
        media: "(prefers-color-scheme: dark)",
        type: "image/svg+xml",
      },
    ],
  },
  };
}

export const viewport: Viewport = {
  colorScheme: "light dark",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: LIGHT_THEME_COLOR },
    { media: "(prefers-color-scheme: dark)", color: DARK_THEME_COLOR },
  ],
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const [locale, messages] = await Promise.all([getLocale(), getMessages()]);
  return (
    <html lang={locale} data-motion="on" suppressHydrationWarning className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <head>
        <DocumentBootstrap />
      </head>
      <body className="min-h-full bg-[var(--ui-page)] font-sans text-[var(--ui-text)] lg:h-dvh lg:overflow-hidden">
        <NextIntlClientProvider locale={locale} messages={selectMessages(messages, "root")}><PwaProvider>{children}</PwaProvider></NextIntlClientProvider>
      </body>
    </html>
  );
}
