"use client";

import { useState, useSyncExternalStore } from "react";
import { addToGoogleWalletAction } from "@/app/tarjeta/actions";
import { isAppleMobile } from "@/domain/wallet/device";

const subscribe = () => () => {};

/**
 * Guardar la tarjeta en Google Wallet. Solo se muestra si está configurado (ADR-048). No afirma que se guardó:
 * Google lo confirma en su propia pantalla. El botón es nuestro y no imita la marca de Google; antes de abrirlo al
 * público hay que cambiarlo por el botón oficial (docs/google-wallet.md).
 */
export function WalletSection({ offered, testMode, hasGooglePass, apple, businessSlug }: { offered: boolean; testMode: boolean; hasGooglePass: boolean; apple: boolean; businessSlug: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const appleDevice = useSyncExternalStore(subscribe, () => isAppleMobile(navigator.userAgent, navigator.maxTouchPoints), () => apple);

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
    <section aria-labelledby="wallet-titulo" className="rounded-[2rem] border border-tabaco/10 bg-papel p-6">
      <h2 id="wallet-titulo" className="text-2xl text-tabaco">
        Tu tarjeta en Google Wallet
      </h2>
      {appleDevice ? (
        <p className="mt-2 leading-7 text-tabaco/75">Por ahora esta opción es solo para teléfonos Android; en tu iPhone o iPad, usa tu tarjeta desde esta página.</p>
      ) : (
        <>
          <p className="mt-2 leading-7 text-tabaco/75">
            {hasGooglePass
              ? "Tu tarjeta de Google Wallet se actualiza sola con cada sello."
              : "Guárdala para ver tus sellos sin abrir el navegador. Se actualiza sola con cada sello."}
            {hasGooglePass && offered ? " Si no terminaste de guardarla o la borraste, agrégala otra vez." : ""}
          </p>
          {offered ? (
            <>
              <button
                type="button"
                onClick={addToGoogle}
                disabled={busy}
                aria-describedby="wallet-nota"
                className="mt-4 min-h-12 cursor-pointer rounded-xl border-2 border-tabaco bg-white px-5 py-2 font-semibold text-tabaco transition hover:bg-tabaco/5 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-blue-500 disabled:cursor-wait disabled:opacity-70 motion-reduce:transition-none"
              >
                {busy ? "Preparando tu tarjeta…" : hasGooglePass ? "Volver a guardar en Google Wallet" : "Guardar en Google Wallet"}
              </button>
              <p id="wallet-nota" className="mt-3 text-sm leading-6 text-tabaco/75">
                Se abre la página de Google: Google te lo confirma en su pantalla.
                {testMode ? " Está en pruebas: solo funciona con las cuentas de Google que el negocio anotó." : ""}
              </p>
            </>
          ) : null}
          <p className="mt-2 text-sm leading-6 text-tabaco/75">Para sumar sellos, muestra siempre el código QR de esta página.</p>
          <div role="alert">
            {error ? <p className="mt-3 rounded-xl border border-alerta/30 bg-alerta/5 px-4 py-3 text-sm text-alerta">{error}</p> : null}
          </div>
        </>
      )}
    </section>
  );
}
