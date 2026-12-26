import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { Suspense } from "react";
import { CartDrawer } from "@/components/CartDrawer";
import { CartProvider } from "@/components/CartProvider";
import { FacebookPixel } from "@/components/FacebookPixel";
import { Footer } from "@/components/Footer";
import GoogleAnalytics from "@/components/GoogleAnalytics";
import { Header } from "@/components/Header";
import { AnnouncementBar } from "@/components/AnnouncementBar";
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
    "CNFans UK (cnfans.co.uk) is an independent direct clothing store selling outerwear, hoodies, tops, trousers and sets from one item with UK, Europe and US delivery.",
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
  const { links } = await fetchSiteSettings();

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
