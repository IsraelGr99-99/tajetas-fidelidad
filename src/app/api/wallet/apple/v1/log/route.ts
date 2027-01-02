import { logMessages } from "@/lib/wallet/apple";

/** Errores que reporta el iPhone (ADR-053). Sin autenticación: así lo define Apple. */
export const POST = (request: Request) => logMessages(request);
