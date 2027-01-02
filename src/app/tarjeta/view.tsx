import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CardQr } from "@/components/customer/CardQr";
import { BirthdayOfferPreferences } from "@/components/customer/BirthdayOfferPreferences";
import { AccountControls } from "@/components/customer/DeleteAccount";
import { WalletSection } from "@/components/customer/WalletSection";
import { BrandMark } from "@/components/loyalty/BrandMark";
import { PassportCard } from "@/components/loyalty/PassportCard";
import { PendingRewards, RewardTerms } from "@/components/loyalty/PendingRewards";
import { describeHistoryEntry } from "@/domain/customer/card";
import { walletDevice } from "@/domain/wallet/device";
import { customerPaths } from "@/domain/customer/business-route";
import { countOf, describeBalance, describeStampRule, stampsText } from "@/domain/loyalty/stamps";
import { formatDateTime } from "@/lib/format";
import { getCustomerSession } from "@/lib/customer/session";
import { getCustomerBusiness } from "@/lib/customer/business";
import { appleStatusForCard } from "@/lib/wallet/apple";
import { walletStatusForCard } from "@/lib/wallet/sync";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { customerSignOutAction } from "./actions";

export async function MyCardView({ businessSlug, searchParams }: { businessSlug: string; searchParams: Promise<{ bienvenida?: string; reactivada?: string; wallet?: string | string[] }> }) {
  const { bienvenida, reactivada, wallet: walletReturn } = await searchParams;
  const [session, { theme, brand }] = await Promise.all([getCustomerSession(businessSlug), getCustomerBusiness(businessSlug)]);
  const paths = customerPaths(businessSlug);
  if (session.status !== "enrolled") redirect(paths.access);

  const { card, customer, campaign, history, program, pending_rewards: pendingRewards } = session.card;
  // Lo ya ganado conserva el texto de su versión; la regla vigente solo describe lo que viene.
  const nextReward = card.rewards_balance > 0 ? (pendingRewards[0]?.description ?? null) : null;
  const [google, apple] = await Promise.all([walletStatusForCard(card.id, businessSlug), appleStatusForCard(card.id, businessSlug)]);
  const supabase = await createSupabaseServerClient();
  const birthdayResult = await supabase?.rpc("get_my_birthday_offer", { p_business_slug: businessSlug });
  const birthday = birthdayResult?.data?.ok ? birthdayResult.data : null;
  const closed = program === "closed";
  const greeting = customer.display_name ? `Hola, ${customer.display_name}` : "Hola";

  return (
    <div className="min-h-dvh bg-[#f3f6fb] text-slate-900">
      <header className="border-b border-slate-200 bg-white/85 backdrop-blur-xl">
      <div className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-5 py-4">
        <Link href={paths.home} aria-label={`${theme.businessName}, ir al inicio`} className="flex min-w-0 items-center gap-3 rounded-xl focus-visible:outline-3 focus-visible:outline-blue-500">
          <BrandMark theme={theme} />
          <span className="min-w-0"><span className="block break-words text-sm font-bold text-slate-900">{theme.businessName}</span><span className="block text-xs text-slate-600">Tarjeta de fidelidad</span></span>
        </Link>
        <form action={customerSignOutAction.bind(null, businessSlug)}>
          <button type="submit" className="min-h-11 cursor-pointer rounded-xl px-3 text-sm font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-950">
            Salir
          </button>
        </form>
      </div>
      </header>

      <main id="contenido" className="mx-auto max-w-3xl space-y-4 px-5 py-4 pb-16 sm:py-8">
        <h1 className="line-clamp-2 break-words text-2xl font-bold tracking-tight text-slate-950 sm:text-4xl">{greeting}</h1>
        {bienvenida ? (
          <p role="status" className="rounded-2xl border border-exito/30 bg-exito/5 px-4 py-2 text-sm leading-6 text-exito">
            ¡Bienvenido! Tu tarjeta está lista.{program === "open" ? " Muestra tu código en tu próxima visita." : ""}
          </p>
        ) : null}
        {reactivada ? <p role="status" className="rounded-2xl border border-exito/30 bg-exito/5 px-4 py-2 text-sm leading-6 text-exito">Tu tarjeta volvió a estar activa. Conservas tus sellos y recompensas.</p> : null}

        <CardQr
          key={program}
          program={program}
          cardId={card.id}
          cardVersion={card.version}
          rewardsAvailable={card.rewards_balance}
          stampsBalance={card.stamps_balance}
          stampsRequired={campaign?.stamps_required ?? 9}
          nextReward={nextReward}
          theme={theme}
        />

        <section aria-label="Resumen de tu tarjeta" className="rounded-[2rem] border border-white bg-white/85 p-6 shadow-[0_16px_45px_rgba(40,66,110,.07)] sm:p-8">
          <p className="text-sm leading-6 text-slate-600">{program === "open" ? "Muestra tu código al pagar para registrar tu visita. Tus sellos y recompensas se actualizan aquí." : "Aquí siguen guardados tus sellos y recompensas."}</p>
          <div className="mt-5 flex flex-wrap gap-2 text-sm"><span className="rounded-full bg-blue-50 px-3 py-1.5 font-semibold text-blue-800">{campaign ? describeBalance(card.stamps_balance, campaign.stamps_required, program === "open") : stampsText(card.stamps_balance)}</span><span className="rounded-full bg-amber-50 px-3 py-1.5 font-semibold text-amber-900">{closed ? countOf(card.rewards_balance, "recompensa guardada", "recompensas guardadas") : countOf(card.rewards_balance, "recompensa disponible", "recompensas disponibles")}</span></div>
        </section>

        {pendingRewards.length > 0 ? (
          <section aria-labelledby="recompensas-titulo" className="rounded-[2rem] bg-papel p-6">
            <h2 id="recompensas-titulo" className="text-2xl text-tabaco">{closed ? "Tus recompensas guardadas" : "Tus recompensas por canjear"}</h2>
            {card.rewards_balance > 1 ? <p className="mt-2 text-sm leading-6 text-tabaco/75">Se canjean de una en una, empezando por la primera que ganaste.</p> : null}
            <PendingRewards rewards={pendingRewards} total={card.rewards_balance} className="mt-2" />
          </section>
        ) : null}

        {campaign ? (
          <PassportCard
            stampsBalance={card.stamps_balance}
            stampsRequired={campaign.stamps_required}
            rewardsAvailable={card.rewards_balance}
            rewardDescription={nextReward ?? "Tu recompensa"}
            program={program}
            theme={theme}
          />
        ) : (
          <p className="rounded-2xl bg-papel p-5 text-tabaco">El programa de fidelidad está en pausa. Tus sellos siguen guardados.</p>
        )}

        <WalletSection
          google={{ offered: google.offered, testMode: google.testMode, saved: google.hasGooglePass }}
          apple={apple}
          device={walletDevice((await headers()).get("user-agent"))}
          returned={typeof walletReturn === "string" ? walletReturn : undefined}
          businessSlug={businessSlug}
        />

        {birthday ? <BirthdayOfferPreferences optedIn={Boolean(birthday.opted_in)} needsRenewal={birthday.needs_renewal === true} month={birthday.month ?? null} day={birthday.day ?? null} businessSlug={businessSlug} />
          : <p className="rounded-2xl bg-papel p-5 text-sm text-tabaco/75">Las preferencias de cumpleaños no están disponibles en este momento.</p>}

        <section aria-labelledby="historial-titulo" className="rounded-[2rem] bg-papel p-6">
          <h2 id="historial-titulo" className="text-2xl text-tabaco">
            Tus movimientos
          </h2>
          {history.length === 0 ? (
            <div className="mt-4 rounded-2xl border border-dashed border-tabaco/25 p-6 text-center">
              <p className="font-display text-xl text-tabaco">Tu historial empieza con la primera visita.</p>
              <p className="mt-2 text-sm leading-6 text-tabaco/75">Aquí verás cada sello y cada recompensa.</p>
            </div>
          ) : (
            <ol className="mt-4 divide-y divide-tabaco/10">
              {history.map((entry) => {
                const d = describeHistoryEntry(entry);
                return (
                  <li key={entry.id} className="flex items-start justify-between gap-4 py-3">
                    <div>
                      <p className={`font-semibold ${d.tone === "reward" ? "text-arcilla-texto" : "text-tabaco"}`}>{d.title}</p>
                      {d.detail ? <p className="text-sm text-tabaco/75">{d.detail}</p> : null}
                    </div>
                    <time dateTime={entry.occurred_at} className="shrink-0 text-right text-sm text-tabaco/75">
                      {formatDateTime(entry.occurred_at)}
                    </time>
                  </li>
                );
              })}
            </ol>
          )}
        </section>

        {campaign ? (
          <section aria-labelledby="reglas-titulo" className="rounded-[2rem] bg-papel p-6 text-sm leading-6 text-tabaco/80">
            <h2 id="reglas-titulo" className="text-2xl text-tabaco">
              Reglas de {campaign.name}
            </h2>
            <p className="mt-1">
              Junta {stampsText(campaign.stamps_required)} y recibe: {campaign.reward_description}.{" "}
              {campaign.stamps_per_purchase ? `${describeStampRule(campaign.stamps_per_purchase)}. ` : ""}
              {campaign.max_earns_per_day ? `Máximo ${countOf(campaign.max_earns_per_day, "visita", "visitas")} con sello por día.` : ""}
            </p>
            {campaign.stamp_conditions ? <Rule title="Qué compras suman sello">{campaign.stamp_conditions}</Rule> : null}
            {campaign.reward_conditions || campaign.reward_cap_max_cents ? (
              <Rule title="Condiciones de la recompensa"><RewardTerms conditions={campaign.reward_conditions} capCents={campaign.reward_cap_max_cents} /></Rule>
            ) : null}
            {brand.terms ? <Rule title="Condiciones del programa">{brand.terms}</Rule> : null}
          </section>
        ) : null}

        <p className="px-1 text-sm"><Link href={paths.privacy} className="font-semibold text-tabaco underline underline-offset-4">Aviso de privacidad</Link></p>

        <AccountControls businessSlug={businessSlug} />
      </main>
    </div>
  );
}

function Rule({ title, children }: { title: string; children: React.ReactNode }) {
  return <div className="mt-3"><h3 className="font-semibold text-tabaco">{title}</h3><div className="whitespace-pre-line break-words">{children}</div></div>;
}
