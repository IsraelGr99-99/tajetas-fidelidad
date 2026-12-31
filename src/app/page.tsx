import type { Metadata, Viewport } from "next";
import { LoyaltyLanding } from "@/components/marketing/LoyaltyLanding";
import { MarketingJsonLd } from "@/components/marketing/MarketingJsonLd";
import { getSignupStatus } from "@/lib/signup";

export const metadata: Metadata = {
  title: { absolute: "Loyalty de iautomexa · Tarjetas de sellos digitales para tu negocio" },
  description: "Tarjeta de sellos digital con el nombre, el logotipo y los colores de tu negocio. Tus clientes la llevan en el teléfono y tú defines la recompensa. Solicita una demo guiada.",
  applicationName: "iautomexa Loyalty",
  alternates: { canonical: "https://loyalty.iautomexa.com/", languages: { "es-MX": "https://loyalty.iautomexa.com/", en: "https://loyalty.iautomexa.com/en" } },
  robots: { index: true, follow: true },
  openGraph: { url: "https://loyalty.iautomexa.com/", locale: "es_MX", type: "website", siteName: "iautomexa Loyalty", title: "Loyalty · Haz que tus clientes quieran volver", description: "Tarjetas de sellos digitales con tu marca, para cualquier giro. Tecnología de iautomexa." },
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = { themeColor: "#fbfcff", width: "device-width", initialScale: 1 };

export default async function Home() {
  const signupOpen = (await getSignupStatus()) === "open";
  return <><MarketingJsonLd locale="es" /><LoyaltyLanding locale="es" signupOpen={signupOpen} /></>;
}
