import type { Metadata } from "next";
import { CreateBusinessForm } from "@/components/platform/CreateBusinessForm";
import { serverEnv } from "@/lib/env";
import { requirePlatformAdmin } from "@/lib/platform/session";

export const metadata: Metadata = { title: "Agregar negocio" };

export default async function NewBusinessPage() {
  await requirePlatformAdmin();
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-3xl text-tabaco sm:text-4xl">Agregar negocio</h1>
        <p className="mt-2 leading-7 text-tabaco/75">Se crea el negocio con su sucursal, su programa y la invitación para la persona dueña. Ella completa la marca, la privacidad y qué compras suman sello.</p>
      </div>
      <CreateBusinessForm publicPrefix={new URL("/c/", serverEnv().NEXT_PUBLIC_APP_URL).toString()} />
    </div>
  );
}
