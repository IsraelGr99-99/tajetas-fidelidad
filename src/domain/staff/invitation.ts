/** Texto que el dueño manda a quien invitó. El enlace es el de entrada, igual para todos: no lleva correo ni datos. */
export function invitationMessage({ name, email, businessName, loginUrl }: { name: string; email: string; businessName: string; loginUrl: string }): string {
  return [
    `Hola, ${name}. Te invité al equipo de ${businessName} en Loyalty, donde registramos los sellos de los clientes.`,
    `1. Abre ${loginUrl}`,
    `2. En «Código por correo» escribe ${email}`,
    "3. Te llegará un código: escríbelo y listo. No necesitas contraseña.",
  ].join("\n");
}
