import type { Metadata } from "next";
import Link from "next/link";
import { ProgramIntro } from "@/components/customer/ProgramIntro";
import { publicTexts } from "@/domain/customer/business-profile";
import { customerPaths } from "@/domain/customer/business-route";
import { getCustomerBusiness } from "@/lib/customer/business";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { theme, brand } = await getCustomerBusiness((await params).slug);
  return { title: `Programa de fidelidad de ${theme.businessName}`, description: publicTexts(theme.businessName, brand).description, robots: { index: false } };
}

export default async function BusinessProgramPage({ params }: Props) {
  const { slug } = await params;
  const profile = await getCustomerBusiness(slug);
  const { theme } = profile;
  const paths = customerPaths(slug);
  return (
    <div className="flex min-h-dvh flex-col bg-[#f3f6fb] text-slate-950">
      <header className="border-b" style={{ backgroundColor: theme.background, color: theme.text, borderColor: `${theme.text}33` }}>
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-5 py-4">
          <span className="min-w-0 break-words text-lg font-bold">{theme.businessName}</span>
          <Link href={paths.access} className="shrink-0 rounded-full border border-current px-5 py-2.5 text-sm font-bold">Mi tarjeta</Link>
        </div>
      </header>
      <main id="contenido" className="flex-1"><ProgramIntro profile={profile} accessHref={paths.access} /></main>
      <footer className="border-t border-slate-200 bg-white px-5 py-6 text-sm text-slate-600">
        <div className="mx-auto flex max-w-5xl flex-wrap justify-between gap-x-6 gap-y-3">
          <Link href={paths.privacy} className="font-semibold underline underline-offset-4">Aviso de privacidad</Link>
          <Link href="/">Con tecnología de iautomexa · Loyalty</Link>
        </div>
      </footer>
    </div>
  );
}
