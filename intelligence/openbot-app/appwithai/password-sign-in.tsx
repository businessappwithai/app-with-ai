/**
 * Sign-in with the generated application's own account, on OpenBot's sign-in screen.
 *
 * OpenBot offers social providers and company SSO; this deployment has neither, because a person is
 * whoever the application says they are. The form posts to the assistant's sign-in proxy, which
 * hands it to the application's Better Auth and keeps its session cookie. What the person can reach
 * in the conversation is what that account can reach.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { signIn } from "./api";

export function PasswordSignIn() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const queryClient = useQueryClient();
  const router = useRouter();

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    const refused = await signIn(
      String(form.get("email") ?? ""),
      String(form.get("password") ?? "")
    );
    setError(refused);
    if (refused === null) {
      // Everything read while signed out is about nobody.
      queryClient.clear();
      await router.navigate({ to: "/" });
    }
    setBusy(false);
  };

  return (
    <form className="flex flex-col gap-2" onSubmit={submit} aria-label="Sign in">
      <p className="mb-1 text-center text-sm text-muted-foreground">
        Use your application account. What you can reach here is what that account can reach.
      </p>
      <label className="text-sm" htmlFor="appwithai-email">
        E-mail
      </label>
      <Input id="appwithai-email" name="email" type="email" autoComplete="username" required />
      <label className="text-sm" htmlFor="appwithai-password">
        Password
      </label>
      <Input
        id="appwithai-password"
        name="password"
        type="password"
        autoComplete="current-password"
        required
      />
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      <Button className="mt-2 h-10 w-full" size="lg" type="submit" disabled={busy}>
        {busy ? "Signing in…" : "Sign in"}
      </Button>
    </form>
  );
}
