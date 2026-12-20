'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { FreshAuthenticator, requestError } from '@/components/AccountSecurity';
import api from '@/lib/axios';

export default function AccountSecurityPage() {
  const { user, isLoading } = useAuth();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function revoke() {
    setBusy(true);
    try {
      await api.post('/auth/factor/revoke-browsers');
      setMessage('Remembered browsers revoked. Your next sign-in will require an authenticator code.');
    } catch (error) {
      setMessage(requestError(error, 'Could not revoke remembered browsers.'));
    } finally {
      setBusy(false);
    }
  }

  const home = user?.role === 'STAFF' ? '/pos' : user?.role === 'KITCHEN' ? '/dashboard/kitchen' : '/dashboard';
  return (
    <main className="brew-signin flex min-h-screen items-center justify-center p-4">
      <div className="brew-panel w-full max-w-lg space-y-5 p-6">
        <h1 className="brew-heading">Account security</h1>
        {isLoading ? <p role="status">Loading…</p> : user ? <>
          <FreshAuthenticator />
          <button type="button" className="brew-button" disabled={busy} onClick={() => void revoke()}>Revoke remembered browsers</button>
          {message && <p role="status">{message}</p>}
          <Link className="brew-rail-link block" href={home}>Back to workspace</Link>
        </> : <Link className="brew-button" href="/login">Staff sign-in</Link>}
      </div>
    </main>
  );
}
