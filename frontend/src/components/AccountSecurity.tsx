'use client';

import { useState } from 'react';
import { isAxiosError } from 'axios';
import api from '@/lib/axios';

export const settingInput = 'block w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-gray-900 focus:ring-2 focus:ring-brand';

export function requestError(error: unknown, fallback: string) {
  const data = isAxiosError(error) ? error.response?.data?.message : undefined;
  return typeof data === 'string' ? data : Array.isArray(data) ? data.join(' ') : fallback;
}

export function FreshAuthenticator() {
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function verify(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(false);
    setMessage('');
    try {
      await api.post('/auth/factor/fresh', { code });
      setCode('');
      setMessage('Verified for five minutes.');
    } catch (err) {
      setError(true);
      setMessage(requestError(err, 'Authenticator verification failed.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="space-y-3" onSubmit={verify}>
      <p className="text-sm text-gray-700">Verify your authenticator before making sensitive changes.</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm font-medium">Authenticator code
          <input className={settingInput} autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}"
            required maxLength={6} value={code} onChange={event => setCode(event.target.value)} />
        </label>
        <button className="brew-button" type="submit" disabled={busy}>Verify</button>
      </div>
      {message && <p role={error ? 'alert' : 'status'} className={error ? 'text-red-800' : 'text-gray-700'}>{message}</p>}
    </form>
  );
}
