/**
 * Login Page - Swiss Clean Design
 *
 * User authentication with email and password
 *
 */

import { useState, useEffect } from 'react';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { signIn } from '@/lib/auth';
import { useAuth } from '@/contexts/auth-context';
import { LanguagePicker } from '@/components/layout/language-picker';
import { ThemeToggle } from '@/components/theme/theme-toggle';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Loader2, LogIn, AlertCircle, Mail, Lock, Shield } from 'lucide-react';
import {
  ACCESS_IS_SCOPED,
  APP_NAME,
  TOTAL_ENTITIES,
  LINE_ITEM_ENTITIES,
} from "@/lib/app-meta";
import { rich, t } from '@/lib/translate';
import { useLanguage } from '@/lib/translations';

interface DemoAccount {
  email: string;
  role: string;
  isAdmin: boolean;
  entities: number;
}

/**
 * The password field's placeholder mask, built from a code point rather than
 * written as a literal row of bullets.
 *
 * Written literally, it reached the browser as the visible text
 * `\u2022\u2022...` — an escape that had itself been escaped — so the first page
 * of every generated application showed eight escape sequences where the mask
 * should be. It is the only attribute value in these templates that is
 * *entirely* non-ASCII, and the only one that mangles: `placeholder="Value\u2026"`
 * a few files over comes through the same bundle as real UTF-8.
 *
 * Neither the generator, the subpath overlay, nor Bun's own TSX transform of
 * this file does it, so it happens inside the generated project's Vite build.
 * Rather than depend on which step, this leaves no non-ASCII literal and no
 * escape sequence for anything to act on.
 */
const BULLET = String.fromCharCode(0x2022);

export const Route = createFileRoute('/auth/login')({
  component: LoginPage,
});

function LoginPage() {
  const navigate = useNavigate();
  const { refreshSession, isAuthenticated } = useAuth();
  const [isPending, setIsPending] = useState(false);
  // False in the HTML the server sends, true once this code runs in the browser and the page has
  // its words. Until then the form is a picture: a click on Sign In submitted nothing, and what was
  // typed went when the page was drawn again in the reader's language.
  const { settled: ready } = useLanguage();
  // Set once the sign-in answered; the move to the dashboard waits for the
  // session to be in the context (the effect below), not for this handler.
  const [signedIn, setSignedIn] = useState(false);

  /*
   * Go to the dashboard once the context says the person is signed in. Calling
   * navigate straight after `await refreshSession()` lost a race: the router
   * renders the new route in a transition, and the layout's guard read the
   * context from before the user was committed — saw nobody signed in and sent
   * a person who had just signed in back here, with every request answering
   * 200. Waiting for `isAuthenticated` makes the order React's, not ours.
   */
  useEffect(() => {
    if (signedIn && isAuthenticated) void navigate({ to: '/dashboard' });
  }, [signedIn, isAuthenticated, navigate]);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [error, setError] = useState('');

  const [demoAccounts, setDemoAccounts] = useState<DemoAccount[]>([]);
  const [demoPassword, setDemoPassword] = useState('');

  useEffect(() => {
    fetch('/api/sys/demo-accounts')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { accounts?: DemoAccount[]; password?: string } | null) => {
        if (!data) return;
        setDemoAccounts(data.accounts ?? []);
        setDemoPassword(data.password ?? '');
      })
      .catch(() => {/* no accounts available — login page works fine without them */});
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setIsPending(true);

    if (!email || !password) {
      setError(t('login.pleaseEnterBothEmailPassword'));
      setIsPending(false);
      return;
    }

    try {
      const { data, error: signInError } = await signIn(email, password);

      if (signInError || !data) {
        const msg = signInError || t('login.invalidEmailPassword');
        setError(msg);
        setIsPending(false);
        return;
      }

      // Persist token so api-client can send Authorization header on subsequent calls.
      const token = (data as Record<string, unknown>)?.token as string | undefined;
      if (token) sessionStorage.setItem('auth_token', token);

      // Refresh auth-context state in-memory, then do a client-side route
      // change. A hard window.location.href navigation triggers Vite's dep
      // optimizer mid-load in development, which races with auth loading and
      // leaves the dashboard stuck on the spinner until the user presses Ctrl+R.
      if (!(await refreshSession())) {
        // Signed in, but the session cannot be read: said, or "Signing in..." would stay for good.
        setError(t('common.unexpectedError'));
        setIsPending(false);
        return;
      }
      setSignedIn(true);
    } catch (err: any) {
      const errorMessage = err?.message || t('common.unexpectedError');
      setError(errorMessage);
      setIsPending(false);
    }
  };

  return (
    // Placed from the top, never centred: the seeded accounts arrive after the form is drawn, and a
    // centred form jumped up as they did, so a press on Sign In at that moment landed on nothing.
    <div className="relative min-h-screen bg-gradient-to-br from-background via-background to-muted/20 flex items-start justify-center px-4 pb-4 pt-20 sm:pt-[14vh]">
      {/* The theme is switchable before anyone has signed in. The choice is
          stored per browser rather than on the account, so there is nothing to
          wait for a session for — and the first screen of the application is a
          poor one to have no say over. */}
      <div className="absolute end-4 top-4 flex items-center gap-1">
        <LanguagePicker />
        <ThemeToggle />
      </div>
      <div className="w-full max-w-md">
        {/* Logo and Title */}
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-20 h-20 rounded-2xl bg-gradient-to-br from-primary to-primary/80 text-primary-foreground shadow-lg mb-6">
            <Shield className="w-10 h-10" />
          </div>
          <h1 className="text-3xl font-bold text-foreground mb-2">{t('login.welcomeBack')}</h1>
          <p className="text-muted-foreground">{t('login.signAccess', { appname: APP_NAME })}</p>
        </div>

        {/* Login Form Card */}
        <div className="rounded-2xl border border-border/60 bg-gradient-to-br from-card to-card/50 backdrop-blur-sm p-8 shadow-lg">
          <form onSubmit={handleSubmit} className="space-y-6">
            {/* Error Message */}
            {error && (
              /* The one place a failed sign-in is reported. A toast beside it said the
                 same thing twice and vanished; this stays beside the fields it is about,
                 and `role="alert"` is what makes a screen reader announce it. */
              <div
                role="alert"
                className="flex items-start gap-3 p-4 rounded-lg bg-destructive/10 border border-destructive/20"
              >
                <AlertCircle className="w-5 h-5 text-destructive flex-shrink-0 mt-0.5" />
                <div className="flex-1">
                  <p className="text-sm text-destructive font-medium">{t('login.signInFailed')}</p>
                  <p className="text-sm text-destructive/80 mt-1">{error}</p>
                </div>
              </div>
            )}

            {/* Email Field */}
            <div className="space-y-2">
              <Label htmlFor="email" className="text-sm font-medium text-foreground">
                {t('login.emailAddress')}
              </Label>
              <div className="relative">
                <Mail className="pointer-events-none absolute start-3 z-10 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
                <Input
                  id="email"
                  type="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="ps-10 bg-background/80 border-border/60"
                  disabled={isPending || !ready}
                  autoComplete="email"
                  required
                />
              </div>
            </div>

            {/* Password Field */}
            <div className="space-y-2">
              <Label htmlFor="password" className="text-sm font-medium text-foreground">
                {t('common.password')}
              </Label>
              <div className="relative">
                <Lock className="pointer-events-none absolute start-3 z-10 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
                <Input
                  id="password"
                  type="password"
                  placeholder={BULLET.repeat(8)}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="ps-10 bg-background/80 border-border/60"
                  disabled={isPending || !ready}
                  autoComplete="current-password"
                  required
                />
              </div>
            </div>

            {/* Remember Me & Forgot Password */}
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-2 rtl:space-x-reverse">
                <Checkbox
                  id="remember"
                  checked={rememberMe}
                  onCheckedChange={(checked) => setRememberMe(checked as boolean)}
                  disabled={isPending || !ready}
                />
                <Label
                  htmlFor="remember"
                  className="text-sm font-normal text-muted-foreground cursor-pointer"
                >
                  {t('login.rememberMe')}
                </Label>
              </div>
              <a
                href="/auth/forgot-password"
                className="text-sm text-primary hover:underline font-medium"
              >
                {t('login.forgotPassword')}
              </a>
            </div>

            {/* Submit Button */}
            <Button
              type="submit"
              className="w-full shadow-md shadow-primary/20"
              disabled={isPending || !ready}
            >
              {isPending ? (
                <>
                  <Loader2 className="me-2 h-4 w-4 animate-spin" />
                  {t('login.signingIn')}
                </>
              ) : (
                <>
                  <LogIn className="me-2 h-4 w-4" />
                  {t('login.signIn')}
                </>
              )}
            </Button>
          </form>

          {/* The manual written at generation: open to everybody, signed in or not. Under the
              form, where it is seen without scrolling past the accounts and moves nothing. */}
          <p className="mt-4 text-center">
            <a
              href="/manual.html"
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm text-primary hover:underline font-medium"
            >
              {t('login.readTheManual')}
            </a>
          </p>

          {/* The seeded accounts, one row each.
              Read at mount from GET /api/sys/demo-accounts which reads
              password_list.txt at the project root. When the file is absent
              (production cleanup) this block is empty and the form shows alone.

              A generated application seeds one account per functional role plus
              an administrator who bypasses every restriction the model wrote —
              so an application you can only sign into as the administrator is
              one whose access control you cannot see. The entity count beside
              each address is the invitation to compare two roles, and clicking
              a row fills the form because retyping an address is exactly the
              friction that stops people comparing them. */}
          {demoAccounts.length > 0 && (
            <>
              <div className="relative my-6">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-border/40"></div>
                </div>
                <div className="relative flex justify-center text-sm">
                  <span className="px-2 bg-card text-muted-foreground bg-gradient-to-r from-card via-card to-card">
                    {t('login.seededAccounts')}
                  </span>
                </div>
              </div>

              <p className="text-sm text-muted-foreground mb-3">
                {rich('login.passwordAllThem', { demoPassword: <code className="px-1.5 py-0.5 rounded bg-muted font-mono text-xs">{demoPassword}</code> })}
                {ACCESS_IS_SCOPED
                  ? ` ${t('login.eachRoleSeesOnlyOwn')}`
                  : ` ${t('login.pickOneFillForm')}`}
                {LINE_ITEM_ENTITIES.length > 0 &&
                  ` ${t("login.countsIncludeLineItems", { count: LINE_ITEM_ENTITIES.length })}`}
              </p>

              <ul className="space-y-1.5">
                {demoAccounts.map((account) => (
                  <li key={account.email}>
                    <button
                      type="button"
                      disabled={!ready}
                      onClick={() => {
                        setEmail(account.email);
                        setPassword(demoPassword);
                      }}
                      className="w-full text-start rounded-md border border-border/60 bg-muted/40 px-3 py-2 transition-colors hover:border-primary hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      <span className="block text-sm font-semibold text-foreground">{account.role}</span>
                      <span className="block font-mono text-xs text-muted-foreground break-all">{account.email}</span>
                      <span className="block text-xs text-muted-foreground">
                        {account.isAdmin
                          ? t('login.allEntities', { totalentities: TOTAL_ENTITIES })
                          : t('login.ofEntities', { entities: account.entities, totalentities: TOTAL_ENTITIES })}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>

              <p className="text-center text-xs text-muted-foreground mt-4">
                {t('login.anyOtherAccountCreatedAdministrator')}
              </p>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="text-center mt-6 space-y-2">
          <div>
            <Link
              to="/"
              className="text-sm text-muted-foreground hover:text-foreground transition-colors"
            >
              {t('login.backToHome')}
            </Link>
          </div>
          <p className="text-xs text-muted-foreground">
            {rich('login.builtWith', { link: <a
              href="https://appwithai.org"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-foreground transition-colors"
            >
              APPWITHAI
            </a> })}
          </p>
        </div>
      </div>
    </div>
  );
}
