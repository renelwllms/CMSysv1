'use client';

import { useCallback, useEffect, useState } from 'react';
import { FreshAuthenticator, requestError, settingInput } from './AccountSecurity';
import api from '@/lib/axios';
import type { User } from '@/types';

const blank = { email: '', fullName: '', password: '', role: 'STAFF' };

export function StaffAccountSettings({ currentId }: { currentId: string }) {
  const [users, setUsers] = useState<User[]>([]);
  const [fields, setFields] = useState(blank);
  const [reset, setReset] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => setUsers((await api.get<User[]>('/auth/staff')).data), []);
  useEffect(() => {
    void load().catch(error => {
      setFailed(true);
      setMessage(requestError(error, 'Could not load staff accounts.'));
    });
  }, [load]);

  async function update(work: () => Promise<unknown>, success: string) {
    setBusy(true);
    setFailed(false);
    setMessage('');
    try {
      await work();
      setMessage(success);
      await load();
    } catch (error) {
      setFailed(true);
      setMessage(requestError(error, 'Could not update the staff account.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="brew-panel space-y-4 p-6">
      <h2 className="brew-heading">Staff accounts</h2>
      <FreshAuthenticator />
      {message && <p role={failed ? 'alert' : 'status'} className={failed ? 'text-red-800' : ''}>{message}</p>}
      <form className="grid gap-3 sm:grid-cols-2" onSubmit={event => {
        event.preventDefault();
        void update(async () => { await api.post('/auth/register', fields); setFields(blank); }, 'Named staff account created.');
      }}>
        <label className="text-sm font-medium">Full name
          <input className={settingInput} value={fields.fullName} onChange={event => setFields({ ...fields, fullName: event.target.value })} required />
        </label>
        <label className="text-sm font-medium">Email
          <input type="email" className={settingInput} value={fields.email} onChange={event => setFields({ ...fields, email: event.target.value })} required />
        </label>
        <label className="text-sm font-medium">Initial password
          <input type="password" autoComplete="new-password" minLength={14} maxLength={72} className={settingInput}
            value={fields.password} onChange={event => setFields({ ...fields, password: event.target.value })} required />
        </label>
        <label className="text-sm font-medium">Role
          <select className={settingInput} value={fields.role} onChange={event => setFields({ ...fields, role: event.target.value })}>
            <option value="STAFF">Staff</option><option value="MANAGER">Manager</option>
            <option value="KITCHEN">Kitchen</option><option value="ADMIN">Administrator</option>
          </select>
        </label>
        <button className="brew-button justify-self-start" disabled={busy} type="submit">Create staff account</button>
      </form>
      <ul className="divide-y divide-gray-200">
        {users.map(user => <li key={user.id} className="space-y-2 py-3">
          <p>{user.fullName} · {user.email} · {user.role}{user.isActive === false && ' · Disabled'}</p>
          {user.id !== currentId && user.isActive !== false && (reset === user.id ? (
            <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
              event.preventDefault();
              void update(async () => {
                await api.post(`/auth/factor/reset/${user.id}`, { password });
                setReset('');
                setPassword('');
              }, 'Authenticator and sessions reset. The staff member can enroll again with the new password.');
            }}>
              <label className="text-sm font-medium">Replacement password
                <input className={settingInput} type="password" autoComplete="new-password" required minLength={14} maxLength={72}
                  value={password} onChange={event => setPassword(event.target.value)} />
              </label>
              <button className="brew-button" type="submit" disabled={busy}>Confirm reset</button>
              <button className="brew-rail-link" type="button" onClick={() => { setReset(''); setPassword(''); }}>Cancel</button>
            </form>
          ) : <div className="flex gap-4">
            <button type="button" className="brew-rail-link" disabled={busy} onClick={() => { setReset(user.id); setPassword(''); }}>Reset authenticator</button>
            <button type="button" className="brew-rail-link" disabled={busy} onClick={() => {
              if (window.confirm(`Disable ${user.fullName} and end their sessions?`)) {
                void update(() => api.post(`/auth/staff/${user.id}/disable`), 'Staff account disabled.');
              }
            }}>Disable account</button>
          </div>)}
        </li>)}
      </ul>
    </section>
  );
}
