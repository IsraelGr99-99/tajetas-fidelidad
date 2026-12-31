"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { PLATFORM_ACCESS_PATH, PLATFORM_AUDIT_PATH, PLATFORM_BUSINESSES_PATH, PLATFORM_PATH, PLATFORM_SERVICE_PATH } from "@/domain/staff/routes";

const ITEMS = [
  { href: PLATFORM_PATH, label: "Inicio" },
  { href: PLATFORM_BUSINESSES_PATH, label: "Negocios", also: `${PLATFORM_PATH}/nuevo` },
  { href: PLATFORM_AUDIT_PATH, label: "Bitácora" },
  { href: PLATFORM_SERVICE_PATH, label: "Servicio" },
  { href: PLATFORM_ACCESS_PATH, label: "Mi acceso" },
];

export function PlatformNav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Panel de plataforma" className="-mx-1 flex flex-wrap justify-between gap-y-1 sm:mx-0 sm:justify-start sm:gap-x-2">
      {ITEMS.map((item) => {
        const inside = pathname === item.href || pathname === item.also || (item.href !== PLATFORM_PATH && pathname.startsWith(`${item.href}/`));
        return (
          // Sin precarga: cada página del panel consulta la base y cuenta para el límite de uso.
          <Link key={item.href} href={item.href} prefetch={false} aria-current={inside ? "page" : undefined}
            className={`inline-flex min-h-11 items-center rounded-full px-[0.3rem] text-[0.8125rem] font-bold min-[400px]:px-2.5 sm:px-4 sm:text-sm ${inside ? "bg-white text-[#2949da] ring-1 ring-slate-200" : "text-slate-700 hover:bg-white/70"}`}>
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
