'use client';

import { useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { isAxiosError } from 'axios';
import type { AuthChallenge } from '@/services/auth.service';
import type { User } from '@/types';
import { useAuth } from '@/contexts/AuthContext';

// Keep the server-rendered fields disabled until the React submit handler is ready.
const subscribeToHydration = () => () => {};
const clientSnapshot = () => true;
const serverSnapshot = () => false;

export default function LoginPage() {
  const router = useRouter();
  const { login, verify } = useAuth();
  const isReady = useSyncExternalStore(subscribeToHydration, clientSnapshot, serverSnapshot);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [challenge, setChallenge] = useState<AuthChallenge>();
  const [code, setCode] = useState('');
  const [remember, setRemember] = useState(false);
  const [recovery, setRecovery] = useState<{ user: User; codes: string[] }>();

  const openWorkspace = (user: User) => {
    router.push(user.role === 'KITCHEN' ? '/dashboard/kitchen' : user.role === 'STAFF' ? '/pos' : '/dashboard');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isReady || isLoading) return;

    setError('');
    setIsLoading(true);

    try {
      if (challenge) {
        const result = await verify(code.trim(), remember);
        if (result.recoveryCodes) setRecovery({ user: result.user, codes: result.recoveryCodes });
        else openWorkspace(result.user);
      } else {
        const result = await login({ email, password });
        setPassword('');
        if ('challenge' in result) setChallenge(result.challenge);
        else openWorkspace(result.user);
      }
    } catch (err) {
      const message = isAxiosError<{ message?: string }>(err) ? err.response?.data?.message : null;
      setError(typeof message === 'string' && message ? message : 'Could not sign in. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <main className="brew-signin grid lg:grid-cols-[minmax(0,1fr)_minmax(23rem,45%)]">
      <section className="mx-auto flex w-full max-w-lg flex-col justify-center px-4 py-10 sm:px-8 lg:py-14">
        <div className="brew-panel p-5 sm:p-8">
          <div className="mb-7 flex flex-wrap items-center justify-between gap-2">
            <Link href="/" className="brew-wordmark"><span className="brew-mark" aria-hidden="true">B</span>BrewPoint</Link>
            <Link href="/" className="brew-rail-link">Back to home</Link>
          </div>
          <h1 className="brew-display text-[clamp(2rem,4vw,3.2rem)]">Staff sign-in</h1>
        {recovery ? (
          <section className="mt-8 space-y-4">
            <h2 className="text-lg font-semibold">Save your recovery codes</h2>
            <p className="text-sm">Keep these codes somewhere private. Each code works once.</p>
            <ul className="grid gap-2 font-mono text-sm sm:grid-cols-2">
              {recovery.codes.map(value => <li key={value}>{value}</li>)}
            </ul>
            <button type="button" className="brew-button" onClick={() => openWorkspace(recovery.user)}>I saved my codes</button>
          </section>
        ) : <form className="mt-8 space-y-6" method="post" onSubmit={handleSubmit}>
          <div role="alert" className="rounded-md bg-red-50 p-4 text-sm font-medium text-red-800 empty:absolute empty:p-0">
            {error}
          </div>
          <noscript>
            <p className="text-sm text-gray-700">Enable JavaScript to sign in to BrewPoint.</p>
          </noscript>
          {challenge ? (
            <fieldset disabled={!isReady || isLoading} className="space-y-4">
              {challenge.type === 'setup' && (
                <div className="space-y-2">
                  <p>Scan this code in your authenticator app, then enter the six-digit code.</p>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={challenge.qrCode} width={180} height={180} alt="Authenticator setup QR code" />
                  <p className="text-sm">Manual setup key <code className="break-all">{challenge.secret}</code></p>
                </div>
              )}
              <label className="block text-sm font-medium">
                {challenge.type === 'setup' ? 'Authenticator code' : 'Authenticator or recovery code'}
                <input className="mt-1 block w-full rounded-md border border-gray-300 bg-white px-4 py-3 text-gray-900 focus:ring-2 focus:ring-brand" autoComplete="one-time-code" autoCapitalize="none"
                  value={code} onChange={event => setCode(event.target.value)} required maxLength={24} />
              </label>
              <label className="flex min-h-11 items-center gap-3 text-sm">
                <input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)} />
                Remember this browser for 30 days
              </label>
              <button type="button" className="brew-rail-link"
                onClick={() => { setChallenge(undefined); setCode(''); setError(''); }}>Back to password</button>
            </fieldset>
          ) : <fieldset disabled={!isReady} className="space-y-4">
            <div>
              <label htmlFor="email" className="mb-1.5 block text-sm font-medium text-gray-700">
                Email address
              </label>
              <input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="block w-full rounded-md border-0 bg-white py-3 px-4 text-gray-900 ring-1 ring-inset ring-gray-300 focus:ring-2 focus:ring-inset focus:ring-brand disabled:bg-gray-100 sm:text-sm sm:leading-6"
              />
            </div>
            <div>
              <label htmlFor="password" className="mb-1.5 block text-sm font-medium text-gray-700">
                Password
              </label>
              <input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="block w-full rounded-md border-0 bg-white py-3 px-4 text-gray-900 ring-1 ring-inset ring-gray-300 focus:ring-2 focus:ring-inset focus:ring-brand disabled:bg-gray-100 sm:text-sm sm:leading-6"
              />
            </div>
          </fieldset>}
          {!challenge && <Link href="/contact?type=demo" className="brew-rail-link">Request a demo</Link>}

          <div>
            <button
              type="submit"
              disabled={!isReady || isLoading}
              className="brew-button w-full"
            >
              {isLoading ? 'Please wait…' : challenge ? 'Verify and sign in' : 'Sign in'}
            </button>
          </div>
        </form>}
        </div>
      </section>
      <div aria-hidden="true" className="brew-signin-image hidden lg:block" />
    </main>
  );
}
