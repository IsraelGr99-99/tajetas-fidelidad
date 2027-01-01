"use client";

import { useState, useSyncExternalStore } from "react";
import { addToGoogleWalletAction } from "@/app/tarjeta/actions";
import { type WalletDevice, walletDevice } from "@/domain/wallet/device";

const subscribe = () => () => {};
const BUTTON = "mt-4 inline-flex min-h-12 cursor-pointer items-center rounded-xl border-2 border-tabaco bg-white px-5 py-2 font-semibold text-tabaco transition hover:bg-tabaco/5 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-blue-500 disabled:cursor-wait disabled:opacity-70 motion-reduce:transition-none";

/** Por qué regresó la descarga de Apple (src/app/c/[slug]/tarjeta/pase-apple/route.ts). */
const RETURNED: Record<string, string> = {
  programa: "Este programa no está sumando sellos por ahora, así que no se puede agregar a Apple Wallet.",
  espera: "Espera un momento antes de volver a intentarlo.",
  error: "No pudimos preparar tu tarjeta para Apple Wallet. Sigue funcionando aquí; inténtalo más tarde.",
};

type Props = {
  google: { offered: boolean; testMode: boolean; saved: boolean };
  apple: { offered: boolean; saved: boolean };
  /** Lo que dice el servidor; el navegador lo corrige (un iPad se presenta como Mac). */
  device: WalletDevice;
  /** Motivo con el que regresó una descarga de Apple. */
  returned?: string;
  businessSlug: string;
};

/**
 * Guardar la tarjeta en Google o Apple Wallet: la que sirva en ese teléfono y solo si está configurada (ADR-048 y 053). No
 * afirma que se guardó: lo confirma cada Wallet. Los botones son nuestros y no imitan la marca de Google ni de Apple; antes
 * de abrirlo al público hay que poner los oficiales (docs/google-wallet.md y docs/apple-wallet.md).
 */
export function WalletSection({ google, apple, device: fromServer, returned, businessSlug }: Props) {
  const device = useSyncExternalStore(subscribe, () => walletDevice(navigator.userAgent, navigator.maxTouchPoints), () => fromServer);
  const hasGoogle = google.offered || google.saved;
  const hasApple = apple.offered || apple.saved;
  const showApple = hasApple && device !== "android";
  const showGoogle = hasGoogle && device !== "apple";
  // En iPhone sin Apple Wallet se explica por qué no hay botón; en Android sin Google no hay nada que explicar.
  const onlyAndroid = device === "apple" && !hasApple && hasGoogle;
  if (!showApple && !showGoogle && !onlyAndroid) return null;
  const error = showApple && returned ? (Object.hasOwn(RETURNED, returned) ? RETURNED[returned] : RETURNED.error) : null;

  return (
    <section aria-labelledby="wallet-titulo" className="rounded-[2rem] border border-tabaco/10 bg-papel p-6">
      <h2 id="wallet-titulo" className="text-2xl text-tabaco">
        {showApple && showGoogle ? "Tu tarjeta en tu teléfono" : showApple ? "Tu tarjeta en Apple Wallet" : "Tu tarjeta en Google Wallet"}
      </h2>
      {onlyAndroid ? (
        <p className="mt-2 leading-7 text-tabaco/75">Por ahora esta opción es solo para teléfonos Android; en tu iPhone o iPad, usa tu tarjeta desde esta página.</p>
      ) : (
        <>
          {showApple ? <AppleWallet {...apple} onDevice={device === "apple"} error={error} businessSlug={businessSlug} /> : null}
          {showGoogle ? <div className={showApple ? "mt-6 border-t border-tabaco/10 pt-4" : undefined}><GoogleWallet {...google} businessSlug={businessSlug} /></div> : null}
          <p className="mt-2 text-sm leading-6 text-tabaco/75">Para sumar sellos, muestra siempre el código QR de esta página.</p>
        </>
      )}
    </section>
  );
}

function ErrorMessage({ children }: { children: string | null }) {
  return <div role="alert">{children ? <p className="mt-3 rounded-xl border border-alerta/30 bg-alerta/5 px-4 py-3 text-sm text-alerta">{children}</p> : null}</div>;
}

function AppleWallet({ offered, saved, onDevice, error, businessSlug }: Props["apple"] & { onDevice: boolean; error: string | null; businessSlug: string }) {
  return (
    <>
      <p className="mt-2 leading-7 text-tabaco/75">
        {saved ? "Tu tarjeta de Apple Wallet se actualiza sola con cada sello." : "Guárdala en tu iPhone y mira tus sellos sin abrir el navegador."}
        {saved && offered ? " Si la borraste, agrégala otra vez." : ""}
      </p>
      {offered ? (
        <>
          {/* Enlace normal: Safari abre Wallet al recibir el archivo. Sin precarga, porque cada descarga firma un pase. */}
          <a href={`/c/${businessSlug}/tarjeta/pase-apple`} aria-describedby="apple-wallet-nota" className={BUTTON}>{saved ? "Volver a agregar a Apple Wallet" : "Agregar a Apple Wallet"}</a>
          <p id="apple-wallet-nota" className="mt-3 text-sm leading-6 text-tabaco/75">
            {onDevice ? "Se abre Wallet y tú confirmas. Si no se abre, entra a esta página desde Safari." : "Abre esta página en tu iPhone para agregarla ahí."}
          </p>
        </>
      ) : null}
      <ErrorMessage>{error}</ErrorMessage>
    </>
  );
}

function GoogleWallet({ offered, testMode, saved, businessSlug }: Props["google"] & { businessSlug: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function addToGoogle() {
    setBusy(true);
    setError(null);
    try {
      const r = await addToGoogleWalletAction(businessSlug);
      if (r.ok) return window.location.assign(r.url);
      setError(r.error);
    } catch {
      setError("No hay conexión. Inténtalo de nuevo.");
    }
    setBusy(false);
  }

  return (
    <>
      <p className="mt-2 leading-7 text-tabaco/75">
        {saved
          ? "Tu tarjeta de Google Wallet se actualiza sola con cada sello."
          : "Guárdala para ver tus sellos sin abrir el navegador. Se actualiza sola con cada sello."}
        {saved && offered ? " Si no terminaste de guardarla o la borraste, agrégala otra vez." : ""}
      </p>
      {offered ? (
        <>
          <button type="button" onClick={addToGoogle} disabled={busy} aria-describedby="wallet-nota" className={BUTTON}>
            {busy ? "Preparando tu tarjeta…" : saved ? "Volver a guardar en Google Wallet" : "Guardar en Google Wallet"}
          </button>
          <p id="wallet-nota" className="mt-3 text-sm leading-6 text-tabaco/75">
            Se abre otra página y Google te lo confirma en su pantalla.
            {testMode ? " Está en pruebas: solo funciona con las cuentas de Google anotadas para probar." : ""}
          </p>
        </>
      ) : null}
      <ErrorMessage>{error}</ErrorMessage>
    </>
  );
}
