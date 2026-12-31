"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { PLATFORM_ACCESS_PATH, PLATFORM_PATH } from "@/domain/staff/routes";

const NEW_PATH = `${PLATFORM_PATH}/nuevo`;

export function PlatformNav() {
  const pathname = usePathname();
  const items = [
    { href: PLATFORM_PATH, label: "Negocios", active: pathname === PLATFORM_PATH || pathname.startsWith(`${PLATFORM_PATH}/negocios/`) },
    { href: NEW_PATH, label: "Agregar negocio", active: pathname === NEW_PATH },
    { href: PLATFORM_ACCESS_PATH, label: "Mi acceso", active: pathname === PLATFORM_ACCESS_PATH },
  ];
  return (
    <nav aria-label="Panel de plataforma" className="flex flex-wrap gap-2">
      {items.map((item) => (
        <Link key={item.href} href={item.href} aria-current={item.active ? "page" : undefined}
          className={`inline-flex min-h-11 items-center rounded-full px-4 text-sm font-bold ${item.active ? "bg-white text-[#2949da] ring-1 ring-slate-200" : "text-slate-700 hover:bg-white/70"}`}>
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
