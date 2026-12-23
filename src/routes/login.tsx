import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import type { FormEvent } from "react";
import { toast } from "sonner";
import { loginMoxeraUser } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const Route = createFileRoute("/login")({ component: Login });
function Login() {
  const nav = useNavigate();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const u = await loginMoxeraUser(identifier, password);
      if (!u) {
        toast.error(
          "Imeshindikana kupata taarifa za account yako. Jaribu tena.",
        );
        return;
      }
      const accountStatus = String(u.status ?? "").toLowerCase();
      if (accountStatus === "banned") {
        toast.error("Account yako imefungiwa.");
        return;
      }
      const canChat = accountStatus === "active";
      nav({ to: canChat ? "/dashboard" : "/payment" });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message.toLowerCase() : "";
      const invalidCredentials =
        message.includes("invalid login credentials") ||
        message.includes("username au password si sahihi");
      toast.error(
        invalidCredentials
          ? "Username au password si sahihi."
          : "Kuingia kumeshindikana kwa sasa. Tafadhali jaribu tena baadaye.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="w-full max-w-md rounded-3xl bg-card p-6 shadow-xl">
        <h1 className="text-2xl font-extrabold text-accent">Login</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Welcome back! Log in to your account.
        </p>
        <form onSubmit={submit} className="mt-6 space-y-4">
          <div>
            <Label htmlFor="login-identifier">Username or Email</Label>
            <Input
              className="mt-1 h-11"
              id="login-identifier"
              autoComplete="username"
              autoCapitalize="none"
              required
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="login-password">Password</Label>
            <Input
              className="mt-1 h-11"
              id="login-password"
              autoComplete="current-password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <Button disabled={busy} className="h-12 w-full font-bold">
            {busy ? "Inaingia…" : "Sign in"}
          </Button>
        </form>
        <div className="mt-3 text-right">
          <Link
            to="/forgot-password"
            className="text-sm font-bold text-primary hover:underline"
          >
            Umesahau Password?
          </Link>
        </div>
        <p className="mt-5 text-center text-sm text-muted-foreground">
          Don't have an account?{" "}
          <Link to="/register" className="font-bold text-primary">
            Create Account
          </Link>
        </p>
      </div>
    </main>
  );
}
