/**
 * Supabase local y desechable para las pruebas de navegador (ADR-051, docs/ci.md).
 *
 *   node scripts/ci-supabase.mjs preparar  <carpeta>   copia supabase/ con la configuración de prueba
 *   (cd <carpeta> && supabase start …)
 *   node scripts/ci-supabase.mjs comprobar <carpeta>   todas las migraciones y la semilla quedaron aplicadas
 *   node scripts/ci-supabase.mjs entorno   <carpeta>   escribe las variables en $GITHUB_ENV, ya enmascaradas
 *
 * Nunca usa un proyecto enlazado ni la nube. `supabase/config.toml` no cambia: los límites de correo
 * de producción se conservan ahí y solo se relajan en la copia.
 */
import { execFileSync, execSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const PROJECT_ID = "loyalty-ci";
const DB_CONTAINER = `supabase_db_${PROJECT_ID}`;
/** Primer puerto de la configuración original. En un equipo con otro Supabase, CI_SUPABASE_PORT_BASE mueve todos. */
const ORIGINAL_BASE = 54320;

const [command, folder] = process.argv.slice(2);
const commands = { preparar, comprobar, entorno };
if (!Object.hasOwn(commands, command) || !folder) fail("Uso: node scripts/ci-supabase.mjs preparar|comprobar|entorno <carpeta>");
const workdir = path.resolve(folder);
commands[command]();

function preparar() {
  const target = path.join(workdir, "supabase");
  if (existsSync(target)) fail(`Ya existe ${target}; usa una carpeta vacía.`);
  cpSync(path.resolve("supabase"), target, { recursive: true, filter: (source) => ![".temp", ".branches"].includes(path.basename(source)) });

  const base = Number(process.env.CI_SUPABASE_PORT_BASE ?? ORIGINAL_BASE);
  if (!Number.isInteger(base)) fail("CI_SUPABASE_PORT_BASE debe ser un número.");
  const port = (original) => String(original - ORIGINAL_BASE + base);
  const file = path.join(target, "config.toml");
  writeFileSync(file, patchToml(readFileSync(file, "utf8"), {
    project_id: `"${PROJECT_ID}"`,
    "api.port": port(54321),
    "db.port": port(54322),
    "db.shadow_port": port(54320),
    "local_smtp.port": port(54324),
    // Muchas cuentas desde una sola IP en pocos minutos: con los límites reales se probaría el límite, no la app.
    "auth.rate_limit.email_sent": "1000",
    "auth.rate_limit.sign_in_sign_ups": "1000",
    "auth.rate_limit.token_verifications": "1000",
    "auth.email.max_frequency": '"1s"',
  }));
  console.log(`Configuración lista en ${target}`);
}

function comprobar() {
  const files = readdirSync(path.join(workdir, "supabase/migrations")).filter((name) => name.endsWith(".sql")).map((name) => name.split("_")[0]).sort();
  const applied = psql("select version from supabase_migrations.schema_migrations order by version").split("\n").filter(Boolean);
  const missing = files.filter((version) => !applied.includes(version));
  if (missing.length || applied.length !== files.length) fail(`Migraciones: ${files.length} archivos, ${applied.length} aplicadas. Faltan: ${missing.join(", ") || "ninguna"}.`);
  const seeded = psql("select count(*) from public.businesses b join public.campaign_versions v on v.business_id = b.id where b.slug = 'negocio-ejemplo'");
  if (seeded !== "1") fail("La semilla no creó el negocio de ejemplo con su regla.");
  console.log(`${files.length} migraciones aplicadas desde cero y semilla presente.`);
}

function entorno() {
  const output = process.env.GITHUB_ENV;
  if (!output) fail("Falta GITHUB_ENV: archivo donde se escriben las variables.");
  const status = JSON.parse(execSync("supabase status -o json", { cwd: workdir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
  // Son llaves de una base que se borra al terminar, pero tampoco deben quedar en el registro.
  for (const [name, value] of Object.entries(status)) if (/KEY|SECRET/.test(name) && value) console.log(`::add-mask::${value}`);

  const values = {
    NEXT_PUBLIC_SUPABASE_URL: status.API_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: status.PUBLISHABLE_KEY,
    SUPABASE_SECRET_KEY: status.SECRET_KEY,
    E2E_MAILPIT_URL: status.MAILPIT_URL ?? status.INBUCKET_URL,
    E2E_DB_CONTAINER: DB_CONTAINER,
  };
  for (const [name, value] of Object.entries(values)) if (!value) fail(`supabase status no devolvió ${name}.`);
  for (const name of ["NEXT_PUBLIC_SUPABASE_URL", "E2E_MAILPIT_URL"]) {
    if (!["127.0.0.1", "localhost"].includes(new URL(values[name]).hostname)) fail(`${name} no es local.`);
  }
  appendFileSync(output, Object.entries(values).map(([name, value]) => `${name}=${value}\n`).join(""));
  console.log(`Variables escritas: ${Object.keys(values).join(", ")}`);
}

/** Cambia solo valores que ya existen; si `config.toml` cambia de forma, falla en vez de ignorarlo. */
function patchToml(text, changes) {
  const pending = new Set(Object.keys(changes));
  let section = "";
  const lines = text.split(/\r?\n/).map((line) => {
    const header = line.match(/^\[([^\]]+)\]/);
    if (header) section = `${header[1]}.`;
    const key = line.match(/^([a-z_0-9]+)\s*=/)?.[1];
    if (!key || !pending.delete(section + key)) return line;
    return `${key} = ${changes[section + key]}`;
  });
  if (pending.size) fail(`config.toml ya no tiene: ${[...pending].join(", ")}`);
  return lines.join("\n");
}

function psql(query) {
  return execFileSync("docker", ["exec", "-i", DB_CONTAINER, "psql", "-U", "postgres", "-At", "-v", "ON_ERROR_STOP=1"], { input: query, encoding: "utf8" }).trim();
}

function fail(message) {
  console.error(message);
  process.exit(1);
}
