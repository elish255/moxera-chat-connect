import { useEffect, useId, useState } from "react";
import { supabase } from "@/lib/supabase";

export type PricedPlan = "activation" | "vip";

const MIN_PLAN_PRICE = 1000;
const MAX_PLAN_PRICE = 100_000_000;

export function isValidPlanPrice(amount: number) {
  return Number.isSafeInteger(amount) && amount >= MIN_PLAN_PRICE && amount <= MAX_PLAN_PRICE;
}

export function usePlanPrice(plan: PricedPlan) {
  const channelId = useId();
  const [price, setPrice] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const client = supabase;
    if (!client) {
      setLoading(false);
      return;
    }

    let active = true;

    async function loadPrice(paymentClient: NonNullable<typeof supabase>) {
      const { data, error } = await paymentClient
        .from("moxera_payment_prices")
        .select("amount")
        .eq("plan", plan)
        .maybeSingle();
      if (!active) return;
      const amount = Number(data?.amount);
      setPrice(!error && isValidPlanPrice(amount) ? amount : null);
      setLoading(false);
    }

    const channel = client
      .channel(`moxera-price-${plan}-${channelId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "moxera_payment_prices", filter: `plan=eq.${plan}` },
        (payload) => {
          const row = payload.new as { amount?: number | string } | undefined;
          const amount = Number(row?.amount);
          setPrice(isValidPlanPrice(amount) ? amount : null);
          setLoading(false);
        },
      )
      .subscribe();

    void loadPrice(client);
    return () => {
      active = false;
      void client.removeChannel(channel);
    };
  }, [plan, channelId]);

  return { price, loading, ready: price !== null };
}
