import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/lib/supabase";
import type { PricedPlan } from "@/lib/moxera-prices";

const MIN_PRICE = 1000;
const MAX_PRICE = 100_000_000;

const PLAN_COPY: Record<PricedPlan, { title: string; label: string; description: string }> = {
  activation: {
    title: "Activation fee ya Moxera",
    label: "Activation fee",
    description:
      "Badilisha activation fee hapa; itasasishwa kwa watumiaji wote kwenye ukurasa wa malipo, ujumbe wa usajili wa SMS na kiasi kitakachotumwa kwa SplashPay.",
  },
  vip: {
    title: "Bei ya VIP ya Moxera",
    label: "Bei ya VIP",
    description:
      "Badilisha bei hapa; itasasishwa kwa watumiaji wote kwenye ukurasa wa malipo na kiasi kitakachotumwa kwa SplashPay.",
  },
};

function formatTzs(amount: number) {
  return `TZS ${amount.toLocaleString("en-US")}`;
}

export function AdminPlanPriceSetting({ adminId, plan }: { adminId: string; plan: PricedPlan }) {
  const copy = PLAN_COPY[plan];
  const [currentPrice, setCurrentPrice] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function loadPrice() {
      if (!supabase) {
        if (active) {
          setMessage("Muunganisho wa Moxera haupatikani.");
          setLoading(false);
        }
        return;
      }

      const { data, error } = await supabase
        .from("moxera_payment_prices")
        .select("amount")
        .eq("plan", plan)
        .maybeSingle();

      if (!active) return;
      if (error || !data) {
        setMessage(`${copy.label} haikupatikana. Jaribu kupakia ukurasa upya.`);
      } else {
        const amount = Number(data.amount);
        setCurrentPrice(amount);
        setDraft(String(amount));
        setMessage(null);
      }
      setLoading(false);
    }

    void loadPrice();
    return () => {
      active = false;
    };
  }, [plan, copy.label]);

  async function savePrice(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const amount = Number(draft);
    if (!Number.isSafeInteger(amount) || amount < MIN_PRICE || amount > MAX_PRICE) {
      setMessage(
        `Weka kiasi kizima kati ya TZS ${MIN_PRICE.toLocaleString()} na TZS ${MAX_PRICE.toLocaleString()}.`,
      );
      return;
    }
    if (!supabase) {
      setMessage("Muunganisho wa Moxera haupatikani.");
      return;
    }

    setSaving(true);
    setMessage(null);
    try {
      const { data, error } = await supabase
        .from("moxera_payment_prices")
        .upsert(
          {
            plan,
            amount,
            updated_by: adminId,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "plan" },
        )
        .select("amount")
        .single();

      if (error) throw error;
      const savedAmount = Number(data.amount);
      setCurrentPrice(savedAmount);
      setDraft(String(savedAmount));
      setMessage(`${copy.label} sasa ni ${formatTzs(savedAmount)} kwa watumiaji wote.`);
      toast.success(`${copy.label} imehifadhiwa.`);
    } catch {
      setMessage("Bei haijahifadhiwa. Hakikisha umeingia kama admin wa Moxera.");
      toast.error(`Imeshindikana kuhifadhi ${copy.label}.`);
    } finally {
      setSaving(false);
    }
  }

  const changed = currentPrice !== null && draft !== "" && Number(draft) !== currentPrice;

  return (
    <section
      className="mt-4 rounded-2xl bg-card p-4 shadow-sm"
      aria-labelledby={`moxera-${plan}-price-title`}
    >
      <div className="max-w-2xl">
        <h2 id={`moxera-${plan}-price-title`} className="font-bold">
          {copy.title}
        </h2>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{copy.description}</p>
        <p className="mt-3 text-sm">
          {copy.label} ya sasa:{" "}
          <strong>
            {loading
              ? "Inapakia…"
              : currentPrice === null
                ? "Haipatikani"
                : formatTzs(currentPrice)}
          </strong>
        </p>
        <form
          className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end"
          onSubmit={savePrice}
        >
          <div className="flex-1">
            <label htmlFor={`moxera-${plan}-price`} className="mb-1 block text-sm font-medium">
              Kiasi kipya (TZS)
            </label>
            <Input
              id={`moxera-${plan}-price`}
              type="number"
              min={MIN_PRICE}
              max={MAX_PRICE}
              step="1"
              inputMode="numeric"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              disabled={loading || currentPrice === null || saving}
              aria-describedby={`moxera-${plan}-price-help`}
              required
            />
          </div>
          <Button type="submit" disabled={loading || saving || !changed}>
            {saving ? "Inahifadhi…" : "Hifadhi bei"}
          </Button>
        </form>
        <p
          id={`moxera-${plan}-price-help`}
          className="mt-2 text-xs leading-relaxed text-muted-foreground"
        >
          Bei mpya itatumika kwa malipo mapya. Ombi la malipo lililotumwa tayari litaendelea na
          kiasi chake cha awali.
        </p>
        {message && (
          <p role="status" className="mt-3 text-sm text-muted-foreground">
            {message}
          </p>
        )}
      </div>
    </section>
  );
}
