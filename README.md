# iautomexa · Loyalty

Tarjetas de lealtad digitales de [iautomexa](https://iautomexa.com) para cualquier negocio. Arquitectura multiempresa: para un cliente nuevo se cambian nombre, logotipo, colores y textos desde la app, sin tocar código ([cómo personalizar un negocio](docs/personalizar-negocio.md)); destino de demo: `https://fidelidad-demo.iautomexa.com` (aún **no publicado**).

## Estado

- ✅ **Etapa 1**: Next.js 16 + TypeScript estricto, sistema visual de marca, landing accesible y headers de seguridad.
- ✅ **Etapa 2** (aplicada en Supabase): esquema multiempresa, ledger append-only, campañas versionadas, RLS y funciones transaccionales para acreditar, canjear, revertir y ajustar.
- ✅ **Etapa 3**: acceso del personal en `/entrar` (login, logout, roles y sucursal).
- ✅ **Etapa 4**: registro de clientes con código por correo, tarjeta con historial y QR temporal en `/c/[slug]/tarjeta`.
- ✅ **Etapa 5**: barra unificada (`/barra`), movimientos y reversos (`/movimientos`), negocio (`/negocio`: resumen de fidelidad, programa, equipo, clientes) y tarjeta del cliente en vivo.
- ✅ **Etapa 7 (Google)**: pase de Google Wallet que se actualiza con cada sello. Apple Wallet está programado y probado con certificados falsos; falta la licencia de Apple (`docs/apple-wallet.md`).
- 🟡 **Etapa 8**: auditoría independiente y correcciones aplicadas (ver `docs/seguridad.md`); falta publicar (ver `docs/despliegue.md`).
- ✅ **Solo sellos** (ADR-041 y ADR-042): sin catálogo, precios, folio, caja, inventario ni NFC. Falta aplicar en la nube la migración que elimina sus tablas; borra datos y tiene [pasos propios](docs/despliegue.md).

### Rutas principales
| Quién | Ruta |
|---|---|
| Público | `/` (página de venta de iautomexa Loyalty) · `/c/[slug]` (página del negocio) · `/c/[slug]/privacidad` |
| Cliente | `/c/[slug]/tarjeta` (registro y acceso en `/c/[slug]/tarjeta/acceso`) · `/tarjeta` (lista las tarjetas de quien tiene sesión) |
| Personal | `/entrar` → `/barra` · `/movimientos` · `/cuenta` |
| Administración | `/negocio` (resumen) · `/negocio/programa` · `/negocio/marca` · `/negocio/equipo` · `/negocio/clientes` |

Google Wallet aparece como no configurado mientras falten sus credenciales. Apple Wallet tampoco aparece sin los suyos.

## Ejecutar localmente

```bash
npm install
cp .env.example .env.local   # en Windows PowerShell: Copy-Item .env.example .env.local
npm run dev
```

## Verificación

```bash
npm run check      # typecheck + lint + pruebas unitarias y de base de datos
npm run build
npx playwright install chromium   # solo la primera vez
npm run test:e2e
```

Las pruebas de base de datos aplican las migraciones reales en PostgreSQL (PGlite, en memoria) con un stub de Supabase Auth; no requieren Docker ni credenciales.

## Documentación

- [Arquitectura y contratos](docs/arquitectura.md)
- [Decisiones](docs/decisiones.md)
- [Personalizar un negocio](docs/personalizar-negocio.md)
- [Seguridad](docs/seguridad.md) · [Privacidad](docs/privacidad.md)
- [Configuración externa: Supabase, Wallet, dominio](docs/implementacion.md)
- [Despliegue](docs/despliegue.md)
- [Recorrido de la demo](docs/demo-publica.md)
- [Hoja de ruta](docs/hoja-de-ruta.md)
