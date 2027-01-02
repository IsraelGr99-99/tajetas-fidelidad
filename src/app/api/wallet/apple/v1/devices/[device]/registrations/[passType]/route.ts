import { listUpdates } from "@/lib/wallet/apple";

/** El iPhone pregunta qué pases cambiaron (ADR-053). Lo autentica su identificador, que solo él conoce. */
export async function GET(request: Request, { params }: { params: Promise<{ device: string; passType: string }> }) {
  const { device, passType } = await params;
  return listUpdates(request, { deviceId: device, passTypeId: passType });
}
