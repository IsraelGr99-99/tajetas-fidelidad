# Registro de decisiones

## 2026-10-22 — Fundamentos

- Se eligió Next.js App Router, React y TypeScript estricto por el stack solicitado.
- La primera pantalla usa CSS/Tailwind sin librería de componentes para conservar una identidad cálida y editorial, evitando un dashboard genérico.
- El CTA comercial dirige a `https://iautomexa.com`.
- Se evita simular registro, sellos o Wallet mientras no existan backend y credenciales.
- Las credenciales se reservan para variables de entorno; `.env.example` solo contiene nombres.

## 2026-10-22 — Primera vertical de producto

- Se separaron las experiencias en `/cliente` y `/empleado` para que cada rol tenga contexto, navegación y estados de disponibilidad propios.
- La vista cliente muestra una tarjeta vacía y una cuenta no conectada; la consola empleado muestra negocio, sucursal y campaña no configurados.
- Las acciones de autenticación y registro de visitas permanecen deshabilitadas para no fingir operaciones exitosas ni inventar datos.
- Se añadieron estados de foco visibles, semántica de progreso, etiquetas asociadas a campos y respeto por `prefers-reduced-motion`.
