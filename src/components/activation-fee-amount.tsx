import { usePlanPrice } from "@/lib/moxera-prices";

export function ActivationFeeAmount() {
  const { price, loading } = usePlanPrice("activation");
  if (loading) return <>…</>;
  return <>{price === null ? "—" : price.toLocaleString()}</>;
}
