import { defineConfig, devices } from "@playwright/test";

// Carga `.env.local` si existe (Node 20.12+), para saber si Supabase está configurado.
try {
  process.loadEnvFile(".env.local");
} catch {
  // Sin `.env.local`: las pruebas que requieren Supabase se omiten.
}

/** En la CI con base real no se guardan trazas: incluirían llaves y sesiones, y el artefacto lo puede bajar cualquiera con lectura. */
const withDatabaseInCi = Boolean(process.env.CI && process.env.E2E_DB_CONTAINER);

const PORT = Number(process.env.E2E_PORT ?? 3100);

export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  // En Windows el primer arranque de Chromium en paralelo puede tardar; margen amplio.
  timeout: 60_000,
  // En CI también se genera el reporte HTML (se sube como artefacto solo si algo falla).
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: "es-MX",
    timezoneId: "America/Mexico_City",
    trace: withDatabaseInCi ? "off" : "retain-on-failure",
    screenshot: withDatabaseInCi ? "only-on-failure" : "off",
    navigationTimeout: 45_000,
  },
  projects: [
    { name: "movil", use: { ...devices["Pixel 7"] } },
    { name: "escritorio", use: { ...devices["Desktop Chrome"] } },
  ],
  webServer: {
    // Prueba contra el build de producción (requiere `npm run build` antes).
    command: `node node_modules/next/dist/bin/next start -p ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    // Marca el servidor de pruebas: fuera de "producción estricta" (src/lib/security/deployment.ts),
    // así el límite por dispositivo no exige la cabecera de IP del hosting.
    env: { E2E: "true" },
  },
});
