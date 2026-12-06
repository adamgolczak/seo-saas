import { Geist } from "next/font/google";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import "./globals.css";

// Self-hosted by next/font (no request to Google from the browser).
// latin-ext carries the Polish letters (ą ę ł ń ó ś ź ż).
const geist = Geist({ subsets: ["latin", "latin-ext"], variable: "--font-geist" });

export async function generateMetadata() {
  const t = await getTranslations("Metadata");
  return { title: t("title"), description: t("description") };
}

export default async function RootLayout({ children }) {
  const locale = await getLocale();
  return (
    <html lang={locale} className={geist.variable}>
      <body>
        <NextIntlClientProvider>{children}</NextIntlClientProvider>
      </body>
    </html>
  );
}
