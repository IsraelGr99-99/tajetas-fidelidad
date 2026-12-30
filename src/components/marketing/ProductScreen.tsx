import styles from "./ProductScreen.module.css";

type Locale = "es" | "en";
export type ScreenKind = "sello" | "canje" | "programa" | "clientes" | "movimientos" | "equipo";

/** Recreaciones ilustrativas de la consola con personas y negocios ficticios. */
const paths: Record<ScreenKind, string> = {
  sello: "/barra", canje: "/barra", programa: "/negocio/programa",
  clientes: "/negocio/clientes", movimientos: "/movimientos", equipo: "/negocio/equipo",
};

const copy = {
  es: {
    customer: "Cliente", goal: 8, stamps: "sellos", scanned: "Código leído", add: "Registrar sello", added: "Lleva 6 de 8",
    reward: "Recompensa lista", rewardName: "Un servicio de cortesía", redeem: "Confirmar canje", once: "Cada código sirve una sola vez",
    rules: [["Sellos necesarios", "8"], ["Recompensa", "Un servicio de cortesía"], ["Espera entre sellos", "10 min"], ["Máximo por día", "3"]],
    colors: "Colores de tu tarjeta", yourBusiness: "Tu negocio", card: "Tarjeta de sellos",
    customers: ["Cliente", "Sellos", "Recompensas"], movements: ["Movimiento", "Cliente", "Sucursal"], team: ["Persona", "Rol", "Sucursal"],
    moves: [["+1 sello", "Ana R.", "Centro"], ["Canje", "Luis M.", "Norte"], ["+1 sello", "Sofía T.", "Centro"], ["Reverso · con motivo", "Ana R.", "Centro"]],
    people: [["Mariana", "Propietario", "Todas"], ["Jorge", "Gerencia", "Centro"], ["Paola", "Personal", "Norte"], ["Iván", "Personal", "Centro"]],
  },
  en: {
    customer: "Customer", goal: 8, stamps: "stamps", scanned: "Code scanned", add: "Add stamp", added: "Now 6 of 8",
    reward: "Reward ready", rewardName: "A complimentary service", redeem: "Confirm redemption", once: "Each code works only once",
    rules: [["Stamps needed", "8"], ["Reward", "A complimentary service"], ["Wait between stamps", "10 min"], ["Daily maximum", "3"]],
    colors: "Your card colors", yourBusiness: "Your business", card: "Stamp card",
    customers: ["Customer", "Stamps", "Rewards"], movements: ["Movement", "Customer", "Location"], team: ["Person", "Role", "Location"],
    moves: [["+1 stamp", "Ana R.", "Downtown"], ["Redemption", "Luis M.", "North"], ["+1 stamp", "Sofía T.", "Downtown"], ["Reversal · with reason", "Ana R.", "Downtown"]],
    people: [["Mariana", "Owner", "All"], ["Jorge", "Manager", "Downtown"], ["Paola", "Staff", "North"], ["Iván", "Staff", "Downtown"]],
  },
} as const;

type Copy = (typeof copy)[Locale];

function Stamps({ filled, goal }: { filled: number; goal: number }) {
  return <div className={styles.stamps}>{Array.from({ length: goal }, (_, i) => <i key={i} className={i < filled ? styles.on : ""}>{i < filled ? "✓" : i + 1}</i>)}</div>;
}

function Scan({ t, redeem }: { t: Copy; redeem: boolean }) {
  return <div className={styles.scan}>
    <div className={styles.panel}>
      <span>{t.customer}</span>
      <strong>{redeem ? "Luis M." : "Ana R."}</strong>
      <Stamps filled={redeem ? t.goal : 6} goal={t.goal} />
    </div>
    <div className={styles.action}>
      <span>{redeem ? t.reward : t.scanned}</span>
      <strong>{redeem ? t.rewardName : `+1 · ${t.added}`}</strong>
      <small>{t.once}</small>
      <div className={styles.confirm}>{redeem ? t.redeem : t.add}</div>
    </div>
  </div>;
}

function Program({ t }: { t: Copy }) {
  return <div className={styles.scan}>
    <div className={styles.panel}>{t.rules.map(([label, value]) => <p key={label} className={styles.rule}><span>{label}</span><b>{value}</b></p>)}</div>
    <div className={styles.action}>
      <span>{t.card}</span>
      <strong>{t.yourBusiness}</strong>
      <small>{t.colors}</small>
      <div className={styles.swatches}><i /><i /><i /></div>
    </div>
  </div>;
}

function Table({ head, rows }: { head: readonly string[]; rows: readonly (readonly string[])[] }) {
  return <div className={styles.table}>
    <p className={styles.tableHead}>{head.map((label) => <span key={label}>{label}</span>)}</p>
    {rows.map((row, i) => <p key={i}><b>{row[0]}</b><span>{row[1]}</span><span>{row[2]}</span></p>)}
  </div>;
}

/** Marco de navegador con una pantalla de la consola. */
export function ProductScreen({ kind, locale, className = "" }: { kind: ScreenKind; locale: Locale; className?: string }) {
  const t = copy[locale];
  return <div className={`${styles.window} ${className}`}>
    <div className={styles.chrome} aria-hidden="true">
      <span className={styles.dots}><i /><i /><i /></span>
      <span className={styles.url}>loyalty.iautomexa.com{paths[kind]}</span>
    </div>
    <div className={styles.body}>
      {(kind === "sello" || kind === "canje") && <Scan t={t} redeem={kind === "canje"} />}
      {kind === "programa" && <Program t={t} />}
      {kind === "clientes" && <Table head={t.customers} rows={[["Ana R.", `6 / ${t.goal}`, "0"], ["Luis M.", `0 / ${t.goal}`, "1"], ["Sofía T.", `3 / ${t.goal}`, "0"], ["Diego P.", `7 / ${t.goal}`, "0"]]} />}
      {kind === "movimientos" && <Table head={t.movements} rows={t.moves} />}
      {kind === "equipo" && <Table head={t.team} rows={t.people} />}
    </div>
  </div>;
}
