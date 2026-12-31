import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { Suspense } from "react";
import { CartDrawer } from "@/components/CartDrawer";
import { CartProvider } from "@/components/CartProvider";
import { FacebookPixel } from "@/components/FacebookPixel";
import { FloatingContact } from "@/components/FloatingContact";
import { Footer } from "@/components/Footer";
import GoogleAnalytics from "@/components/GoogleAnalytics";
import { Header } from "@/components/Header";
import { AnnouncementBar } from "@/components/AnnouncementBar";
import { getDirectTelegramLinkFromSettings, getDirectWhatsappLinkFromSettings } from "@/lib/contactLinks";
import { SITE_NAME, SITE_URL } from "@/lib/site";
import { fetchSiteSettings } from "@/lib/siteSettings";
import { WhatsAppChannelPopup } from "@/components/WhatsAppChannelPopup";
import { CountryCurrencyController } from "@/components/CountryCurrencyPreferences";
import { StorefrontChromeGate } from "@/components/StorefrontChromeGate";
import "./globals.css";

const inter = Inter({
  variable: "--font-ui",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: `${SITE_NAME} | Everyday Apparel, Hoodies, Jackets & Sets`,
    template: `%s | ${SITE_NAME}`,
  },
  description:
    "Shop everyday apparel from CNFans UK, including hoodies, jackets, trousers, tops and matching sets. Source-direct clothing with UK and Europe delivery support.",
  applicationName: SITE_NAME,
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    url: SITE_URL,
  },
  twitter: {
    card: "summary_large_image",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const settings = await fetchSiteSettings();
  const { links } = settings;
  const personalWhatsappUrl = getDirectWhatsappLinkFromSettings(settings);
  const personalTelegramUrl = getDirectTelegramLinkFromSettings(settings);

  return (
    <html lang="en-GB" className={inter.variable}>
      <body>
        <CartProvider>
          <StorefrontChromeGate>
            <AnnouncementBar channelUrl={links.whatsappChannelUrl} />
            <Header />
          </StorefrontChromeGate>
          <main>{children}</main>
          <StorefrontChromeGate>
            <Footer />
            <CartDrawer />
            <FloatingContact
              personalWhatsappUrl={personalWhatsappUrl}
              personalTelegramUrl={personalTelegramUrl}
              whatsappChannelUrl={links.whatsappChannelUrl}
              telegramChannelUrl={links.telegramChannelUrl}
            />
            <WhatsAppChannelPopup channelUrl={links.whatsappChannelUrl} />
            <CountryCurrencyController />
          </StorefrontChromeGate>
        </CartProvider>
        <Suspense fallback={null}>
          <GoogleAnalytics />
        </Suspense>
        <Suspense fallback={null}>
          <FacebookPixel />
        </Suspense>
      </body>
    </html>
  );
}
