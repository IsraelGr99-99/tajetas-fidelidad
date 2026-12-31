import type { Metadata, Viewport } from "next";
import { LoyaltyLanding } from "@/components/marketing/LoyaltyLanding";
import { MarketingJsonLd } from "@/components/marketing/MarketingJsonLd";
import { getSignupStatus } from "@/lib/signup";

export const metadata: Metadata = {
  title: { absolute: "Loyalty by iautomexa · Digital stamp cards for your business" },
  description: "A digital stamp card with your business name, logo and colors. Customers carry it on their phone and you define the reward. Request a guided demo.",
  applicationName: "iautomexa Loyalty",
  alternates: { canonical: "https://loyalty.iautomexa.com/en", languages: { "es-MX": "https://loyalty.iautomexa.com/", en: "https://loyalty.iautomexa.com/en" } },
  robots: { index: true, follow: true },
  openGraph: { url: "https://loyalty.iautomexa.com/en", locale: "en_US", type: "website", siteName: "iautomexa Loyalty", title: "Loyalty · Give your customers a reason to return", description: "Digital stamp cards with your brand, for any kind of business. Technology by iautomexa." },
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = { themeColor: "#fbfcff", width: "device-width", initialScale: 1 };

export default async function EnglishLanding() {
  const signupOpen = (await getSignupStatus()) === "open";
  return <><MarketingJsonLd locale="en" /><LoyaltyLanding locale="en" signupOpen={signupOpen} /></>;
}
