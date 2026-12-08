import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { supabase } from "@/lib/supabase";

type PaymentProvider = "splashpay" | "dalipay";

const PROVIDER_LABEL: Record<PaymentProvider, string> = {
  splashpay: "SplashPay",
  dalipay: "Dalipay",
};

function toPaymentProvider(value: unknown): PaymentProvider {
  return value === "dalipay" ? "dalipay" : "splashpay";
}

export function AdminPaymentProviderSetting({ adminId }: { adminId: string }) {
  const [currentProvider, setCurrentProvider] = useState<PaymentProvider | null>(null);
  const [draft, setDraft] = useState<PaymentProvider>("splashpay");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function loadProvider() {
      if (!supabase) {
        if (active) {
          setMessage("Muunganisho wa Moxera haupatikani.");
          setLoading(false);
        }
        return;
      }

      const { data, error } = await supabase
        .from("moxera_payment_settings")
        .select("provider")
        .eq("key", "active")
        .maybeSingle();

      if (!active) return;
      if (error || !data) {
        setMessage("Provider ya malipo haikupatikana. Jaribu kupakia ukurasa upya.");
      } else {
        const provider = toPaymentProvider(data.provider);
        setCurrentProvider(provider);
        setDraft(provider);
        setMessage(null);
      }
      setLoading(false);
    }

    void loadProvider();
    return () => {
      active = false;
    };
  }, []);

  async function saveProvider(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) {
      setMessage("Muunganisho wa Moxera haupatikani.");
      return;
    }

    setSaving(true);
    setMessage(null);
    try {
      const { data, error } = await supabase
        .from("moxera_payment_settings")
        .upsert(
          {
            key: "active",
            provider: draft,
            updated_by: adminId,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "key" },
        )
        .select("provider")
        .single();

      if (error) throw error;
      const saved = toPaymentProvider(data.provider);
      setCurrentProvider(saved);
      setDraft(saved);
      setMessage(`Malipo mapya sasa yanapitia ${PROVIDER_LABEL[saved]} kwa watumiaji wote.`);
      toast.success(`Provider ya malipo sasa ni ${PROVIDER_LABEL[saved]}.`);
    } catch {
      setMessage("Provider haijahifadhiwa. Hakikisha umeingia kama admin wa Moxera.");
      toast.error("Imeshindikana kuhifadhi provider ya malipo.");
    } finally {
      setSaving(false);
    }
  }

  const changed = currentProvider !== null && draft !== currentProvider;

  return (
    <section className="mt-4 rounded-2xl bg-card p-4 shadow-sm" aria-labelledby="moxera-payment-provider-title">
      <div className="max-w-2xl">
        <h2 id="moxera-payment-provider-title" className="font-bold">
          Provider ya malipo
        </h2>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
          Chagua mtoa huduma wa malipo kwa malipo mapya ya watumiaji wote. Malipo yaliyoanzishwa tayari
          yataendelea kukaguliwa kupitia provider yake ya awali.
        </p>
        <p className="mt-3 text-sm">
          Provider ya sasa:{" "}
          <strong>
            {loading ? "Inapakia…" : currentProvider === null ? "Haipatikani" : PROVIDER_LABEL[currentProvider]}
          </strong>
        </p>
        <form className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-end" onSubmit={saveProvider}>
          <div className="flex-1">
            <label htmlFor="moxera-payment-provider" className="mb-1 block text-sm font-medium">
              Chagua provider
            </label>
            <select
              id="moxera-payment-provider"
              className="h-10 w-full rounded-md border bg-background px-3 text-sm"
              value={draft}
              disabled={loading || currentProvider === null || saving}
              onChange={(event) => setDraft(toPaymentProvider(event.target.value))}
            >
              <option value="splashpay">SplashPay</option>
              <option value="dalipay">Dalipay</option>
            </select>
          </div>
          <Button type="submit" disabled={loading || saving || !changed}>
            {saving ? "Inahifadhi…" : "Hifadhi provider"}
          </Button>
        </form>
        {message && (
          <p role="status" className="mt-3 text-sm text-muted-foreground">
            {message}
          </p>
        )}
      </div>
    </section>
  );
}
