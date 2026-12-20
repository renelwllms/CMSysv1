'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import api from '@/lib/axios';
import type { KitchenStation } from '@/services/kitchen-stations.service';
import { FreshAuthenticator, requestError, settingInput } from './AccountSecurity';

type PrintStatus = {
  enabled: boolean;
  configured: boolean;
  lastSeenAt?: string;
  testedAt?: string;
  jobs: { id: string; kind: string; state: string; order?: { orderNumber: string } }[];
};

const jobLabels: Record<string, string> = {
  QUEUED: 'Queued', CLAIMED: 'Sending', PRINTED: 'Sent to printer', CANCELLED: 'Cancelled', REVIEW: 'Check printer',
};

function useSettingsActions(load: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const update = () => void load().catch(error => {
      setFailed(true);
      setMessage(requestError(error, 'Could not load kitchen settings.'));
    });
    update();
    const timer = setInterval(update, 8000);
    return () => clearInterval(timer);
  }, [load]);

  async function change(action: () => Promise<unknown>, success: string) {
    setBusy(true);
    setFailed(false);
    setMessage('');
    try {
      await action();
      setMessage(success);
      await load();
    } catch (error) {
      setFailed(true);
      setMessage(requestError(error, 'Could not update kitchen settings.'));
    } finally {
      setBusy(false);
    }
  }

  return { busy, message, failed, change };
}

export function KitchenSettings() {
  const [stations, setStations] = useState<KitchenStation[]>([]);
  const [stationName, setStationName] = useState('');
  const [code, setCode] = useState('');
  const load = useCallback(async () => {
    setStations((await api.get<KitchenStation[]>('/kitchen-stations/admin')).data);
  }, []);

  const { busy, message, failed, change } = useSettingsActions(load);

  return (
    <section className="brew-panel space-y-6 p-6" aria-labelledby="kitchen-settings-heading">
      <h2 className="brew-heading" id="kitchen-settings-heading">Kitchen settings</h2>
      <FreshAuthenticator />
      {message && <p role={failed ? 'alert' : 'status'} className={failed ? 'text-red-800' : 'text-gray-700'}>{message}</p>}
      <div className="space-y-3 border-t border-gray-200 pt-4">
        <h3 className="text-lg font-semibold">Kitchen Displays</h3>
        <p className="text-sm">On the kitchen device, open <Link href="/dashboard/kitchen" className="underline">Kitchen Display</Link> in a browser without a staff session.</p>
        <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
          event.preventDefault();
          void change(async () => {
            const { data } = await api.post<{ code: string }>('/kitchen-stations/admin', { name: stationName });
            setCode(data.code);
            setStationName('');
          }, 'Pairing code created. It expires in ten minutes.');
        }}>
          <label className="text-sm font-medium">Display name
            <input className={settingInput} required maxLength={80} value={stationName} onChange={event => setStationName(event.target.value)} />
          </label>
          <button className="brew-button" disabled={busy} type="submit">Create pairing code</button>
        </form>
        {code && <p className="text-sm">Pairing code <code className="font-semibold">{code}</code></p>}
        <ul className="divide-y divide-gray-200">
          {stations.map(station => <li className="flex flex-wrap items-center justify-between gap-3 py-2" key={station.id}>
            <span>{station.name} · {station.pairedAt ? `Paired until ${new Date(station.expiresAt).toLocaleDateString()}` : 'Awaiting pairing'}</span>
            <button type="button" className="brew-rail-link" disabled={busy} onClick={() =>
              void change(() => api.post(`/kitchen-stations/admin/${station.id}/revoke`), 'Display access revoked.')}>Revoke access</button>
          </li>)}
        </ul>
      </div>
      <PrinterSettings destination="KITCHEN" />
      <PrinterSettings destination="RECEPTION" />
    </section>
  );
}

function PrinterSettings({ destination }: { destination: 'KITCHEN' | 'RECEPTION' }) {
  const query = '?destination=' + destination;
  const [printing, setPrinting] = useState<PrintStatus>();
  const [credential, setCredential] = useState('');
  const [orderNumber, setOrderNumber] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const load = useCallback(async () => {
    setPrinting((await api.get<PrintStatus>('/kitchen-print/settings' + query)).data);
  }, [query]);

  const { busy, message, failed, change } = useSettingsActions(load);

  const online = printing?.lastSeenAt && Date.now() - Date.parse(printing.lastSeenAt) < 30_000;
  return (
      <div className="space-y-3 border-t border-gray-200 pt-4">
        <h3 className="text-lg font-semibold">{destination === 'KITCHEN' ? 'Kitchen · Preparation tickets' : 'Reception · Paid receipts'}</h3>
        {message && <p role={failed ? 'alert' : 'status'}>{message}</p>}
        {printing && <>
          <p className="text-sm">{printing.enabled ? 'Automatic printing on' : 'Automatic printing off'} · {
            !printing.configured ? 'Print service awaiting setup' : online ? 'Print service connected' : 'Print service offline'
          }</p>
          <button type="button" className="brew-rail-link" disabled={busy} onClick={() => {
            if (printing.configured && !window.confirm('Replace the print service credential and turn printing off?')) return;
            void change(async () => {
              const { data } = await api.post<{ credential: string }>('/kitchen-print/settings/provision' + query);
              setCredential(data.credential);
              setConfirmed(false);
            }, 'Use this credential to configure the local print service.');
          }}>{printing.configured ? 'Replace print service credential' : 'Create print service credential'}</button>
          {credential && <p className="break-all text-sm">Print service credential <code>{credential}</code></p>}
          <div className="flex flex-wrap items-center gap-3">
            <button className="brew-button" type="button" disabled={busy || !printing.configured} onClick={() =>
              void change(() => api.post('/kitchen-print/settings/test' + query), 'Test ticket queued.')
            }>Print test ticket</button>
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" disabled={busy || !printing.testedAt || printing.enabled} checked={confirmed}
                onChange={event => setConfirmed(event.target.checked)} />I checked the physical test ticket
            </label>
            <button className="brew-button" type="button" disabled={busy || (!printing.enabled && (!confirmed || !printing.testedAt))}
              onClick={() => void change(() => api.post('/kitchen-print/settings' + query, {
                enabled: !printing.enabled, physicalTestConfirmed: confirmed,
              }), printing.enabled ? 'Automatic printing is off.' : 'Automatic printing is on.')}>
              Turn printing {printing.enabled ? 'off' : 'on'}
            </button>
          </div>
          <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
            event.preventDefault();
            void change(() => api.post('/kitchen-print/settings/reprint' + query, { orderNumber }), 'Reprint queued.');
          }}>
            <label className="text-sm font-medium">Order number
              <input className={settingInput} required value={orderNumber} onChange={event => setOrderNumber(event.target.value)} />
            </label>
            <button className="brew-button" type="submit" disabled={busy || !printing.enabled}>Reprint ticket</button>
          </form>
          {printing.jobs.length > 0 && <ul className="divide-y divide-gray-200 text-sm">
            {printing.jobs.map(job => <li key={job.id} className="flex justify-between gap-3 py-2">
              <span>{job.order?.orderNumber ?? (job.kind === 'TEST' ? 'Printer test' : 'Order ticket')}{job.kind === 'REPRINT' && ' · Reprint'}</span>
              <span>{jobLabels[job.state] ?? job.state}</span>
            </li>)}
          </ul>}
        </>}
      </div>
  );
}
