'use client';

import { useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { isAxiosError } from 'axios';
import { useAuth } from '@/contexts/AuthContext';

// Keep the server-rendered fields disabled until the React submit handler is ready.
const subscribeToHydration = () => () => {};
const clientSnapshot = () => true;
const serverSnapshot = () => false;

export default function LoginPage() {
  const router = useRouter();
  const { login } = useAuth();
  const isReady = useSyncExternalStore(subscribeToHydration, clientSnapshot, serverSnapshot);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isReady || isLoading) return;

    setError('');
    setIsLoading(true);

    try {
      const user = await login({ email, password });
      if (user.role === 'KITCHEN') {
        router.push('/dashboard/kitchen');
      } else if (user.role === 'STAFF') {
        router.push('/pos');
      } else {
        router.push('/dashboard');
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
        <form className="mt-8 space-y-6" method="post" onSubmit={handleSubmit}>
          <div role="alert" className="rounded-md bg-red-50 p-4 text-sm font-medium text-red-800 empty:absolute empty:p-0">
            {error}
          </div>
          <noscript>
            <p className="text-sm text-gray-700">Enable JavaScript to sign in to BrewPoint.</p>
          </noscript>
          <fieldset disabled={!isReady} className="space-y-4">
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
          </fieldset>

          <details className="text-sm text-gray-700">
            <summary className="min-h-11 cursor-pointer py-3 font-semibold">Read-only demo accounts</summary>
            <ul className="list-disc list-inside space-y-1">
              <li>Demo Admin: demo-admin@cafe.com / DemoAdmin123!</li>
              <li>Demo Manager: demo-manager@cafe.com / DemoManager123!</li>
              <li>Demo Staff: demo-staff@cafe.com / DemoStaff123!</li>
              <li>Demo Kitchen: demo-kitchen@cafe.com / DemoKitchen123!</li>
            </ul>
          </details>

          <div>
            <button
              type="submit"
              disabled={!isReady || isLoading}
              className="brew-button w-full"
            >
              {isLoading ? 'Signing in...' : 'Sign in'}
            </button>
          </div>
        </form>
        </div>
      </section>
      <div aria-hidden="true" className="brew-signin-image hidden lg:block" />
    </main>
  );
}
