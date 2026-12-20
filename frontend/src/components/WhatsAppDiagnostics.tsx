'use client';

import { useEffect, useState } from 'react';
import api from '@/lib/axios';

type Outcome = 'FAILED' | 'BLOCKED' | 'ACCEPTED' | 'WEBHOOK';
type DiagnosticEvent = {
  id: string;
  createdAt: string;
  outcome: Outcome;
  summary: string;
  statusCode: number | null;
  metaCode: number | null;
  metaSubcode: number | null;
  metaType: string | null;
  transportCode: string | null;
};
type Diagnostics = {
  enabled: boolean;
  apiVersion: string;
  apiVersionSource: 'environment' | 'default';
  updatedAt: string | null;
  configuration: {
    phoneNumber: boolean;
    businessAccount: boolean;
    accessToken: boolean;
    webhookToken: boolean;
    webhookSignature: boolean;
    countryCode: boolean;
  };
  events: DiagnosticEvent[];
};

const status = {
  FAILED: { label: 'Send failed', style: 'bg-red-50 text-red-900' },
  BLOCKED: { label: 'Blocked before send', style: 'bg-amber-50 text-amber-950' },
  ACCEPTED: { label: 'Accepted by Meta', style: 'bg-emerald-50 text-emerald-950' },
  WEBHOOK: { label: 'Webhook received', style: 'bg-gray-100 text-gray-800' },
} satisfies Record<Outcome, { label: string; style: string }>;

const configurationLabels = {
  phoneNumber: 'Phone Number ID',
  businessAccount: 'Business Account ID',
  accessToken: 'Access token',
  webhookToken: 'Webhook verification token',
  webhookSignature: 'Webhook signature verification',
  countryCode: 'Default country code',
} satisfies Record<keyof Diagnostics['configuration'], string>;

const formatTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function WhatsAppDiagnostics({ revision }: { revision: number }) {
  const [snapshot, setSnapshot] = useState<Diagnostics>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [failuresOnly, setFailuresOnly] = useState(false);

  useEffect(() => {
    const request = new AbortController();
    api.get<Diagnostics>('/admin/whatsapp-settings/diagnostics', { signal: request.signal })
      .then(({ data }) => {
        if (!request.signal.aborted) {
          setSnapshot(data);
          setError(false);
        }
      })
      .catch(() => {
        if (!request.signal.aborted) setError(true);
      })
      .finally(() => {
        if (!request.signal.aborted) setLoading(false);
      });
    return () => request.abort();
  }, [refresh, revision]);

  const events = snapshot?.events.filter(event => !failuresOnly || event.outcome === 'FAILED' || event.outcome === 'BLOCKED');

  return (
    <section className="mt-8 space-y-4 border-t border-gray-200 pt-6" aria-labelledby="whatsapp-diagnostics-heading">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id="whatsapp-diagnostics-heading" className="text-base font-semibold text-gray-900">WhatsApp diagnostics</h3>
        <button type="button" className="brew-rail-link min-h-11 px-3" disabled={loading} onClick={() => {
          setLoading(true);
          setRefresh(value => value + 1);
        }}>
          {loading ? 'Loading…' : 'Refresh'}
        </button>
      </div>
      {error && <p role="alert" className="text-sm font-medium text-red-900">Could not load the latest diagnostics. Try refreshing.</p>}
      {loading && !snapshot && <p role="status" className="text-sm text-gray-600">Loading recent WhatsApp activity…</p>}

      {snapshot && <>
        <dl className="grid gap-3 rounded-lg bg-gray-50 p-4 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-gray-600">Messaging</dt>
            <dd className="font-semibold text-gray-900">{snapshot.enabled ? 'Enabled' : 'Off'}</dd>
          </div>
          <div>
            <dt className="text-gray-600">Meta Graph API</dt>
            <dd className="font-semibold text-gray-900">
              {snapshot.apiVersion} {snapshot.apiVersionSource === 'default' ? '(app default)' : '(server setting)'}
            </dd>
          </div>
          <div>
            <dt className="text-gray-600">Settings last saved</dt>
            <dd className="font-semibold text-gray-900">{snapshot.updatedAt ? formatTime.format(new Date(snapshot.updatedAt)) : 'Never'}</dd>
          </div>
        </dl>
        <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-gray-700" aria-label="WhatsApp configuration checks">
          {(Object.keys(configurationLabels) as (keyof typeof configurationLabels)[]).map(key => (
            <li key={key}>{configurationLabels[key]} <strong>{snapshot.configuration[key] ? 'Set' : 'Missing'}</strong></li>
          ))}
        </ul>
        {snapshot.enabled && !snapshot.configuration.webhookSignature && (
          <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">Set the Meta app secret on the server to receive WhatsApp webhooks.</p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="font-semibold text-gray-900">Recent activity</h4>
          <label className="flex min-h-11 items-center gap-2 text-sm text-gray-700">
            <input type="checkbox" checked={failuresOnly} onChange={event => setFailuresOnly(event.target.checked)} />
            Failures only
          </label>
        </div>
        <p className="text-sm text-gray-600">Meta acceptance means the request reached Meta. A webhook entry means a request reached BrewPoint.</p>
        {events?.length ? <ul aria-label="Recent WhatsApp activity" className="divide-y divide-gray-200 rounded-lg border border-gray-200">
          {events.map(event => (
            <li key={event.id} className="space-y-1 p-3 text-sm">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className={`rounded px-2 py-1 font-semibold ${status[event.outcome].style}`}>{status[event.outcome].label}</span>
                <time dateTime={event.createdAt} className="text-gray-700">{formatTime.format(new Date(event.createdAt))}</time>
                {event.statusCode !== null && <span className="font-mono text-gray-700">HTTP {event.statusCode}</span>}
                {event.metaCode !== null && <span className="font-mono text-gray-700">Meta {event.metaCode}</span>}
                {event.metaSubcode !== null && <span className="font-mono text-gray-700">Subcode {event.metaSubcode}</span>}
                {event.metaType && <span className="break-all font-mono text-gray-700">{event.metaType}</span>}
                {event.transportCode && <span className="break-all font-mono text-gray-700">{event.transportCode}</span>}
              </div>
              {(event.outcome === 'FAILED' || event.outcome === 'BLOCKED') && <p className="text-gray-700">{event.summary}</p>}
            </li>
          ))}
        </ul> : <p role="status" className="rounded-lg bg-gray-50 p-4 text-sm text-gray-700">
          {failuresOnly ? 'No recent failures recorded.' : 'No WhatsApp activity has been recorded yet.'}
        </p>}
      </>}
    </section>
  );
}
