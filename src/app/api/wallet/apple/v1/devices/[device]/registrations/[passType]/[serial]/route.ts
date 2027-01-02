import { registerDevice, unregisterDevice } from "@/lib/wallet/apple";

/** El iPhone registra o da de baja un pase (ADR-053). Lo autentica el token del pase. */
type Context = { params: Promise<{ device: string; passType: string; serial: string }> };
const path = async ({ params }: Context) => {
  const { device, passType, serial } = await params;
  return { deviceId: device, passTypeId: passType, serial };
};
export const POST = async (request: Request, context: Context) => registerDevice(request, await path(context));
export const DELETE = async (request: Request, context: Context) => unregisterDevice(request, await path(context));
