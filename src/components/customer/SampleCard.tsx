import { PassportCard } from "@/components/loyalty/PassportCard";
import type { CardTheme } from "@/domain/loyalty/branding";
import { type PublicRule, sampleBalance } from "@/domain/customer/public-rule";

/** Tarjeta de ejemplo con el número real de sellos. Sin programa activo no hay ejemplo que mostrar. */
export function SampleCard({ theme, rule }: { theme: CardTheme; rule: PublicRule | null }) {
  if (!rule) return null;
  return <PassportCard sample stampsBalance={sampleBalance(rule.stampsRequired)} stampsRequired={rule.stampsRequired} rewardsAvailable={0} rewardDescription={rule.reward} theme={theme} />;
}
