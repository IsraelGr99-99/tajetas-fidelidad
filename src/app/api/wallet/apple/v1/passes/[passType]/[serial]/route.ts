import { sendPass } from "@/lib/wallet/apple";

/** El iPhone descarga el pase al día (ADR-053). Lo autentica el token del pase. */
export async function GET(request: Request, { params }: { params: Promise<{ passType: string; serial: string }> }) {
  const { passType, serial } = await params;
  return sendPass(request, { passTypeId: passType, serial });
}
