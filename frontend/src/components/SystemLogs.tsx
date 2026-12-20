'use client';

import { useEffect, useState } from 'react';
import api from '@/lib/axios';
import { requestError, settingInput } from './AccountSecurity';
import { WhatsAppDiagnostics } from './WhatsAppDiagnostics';

type Level = 'all' | 'info' | 'warn' | 'error';
type SystemEvent = {
  at: string;
  source: 'backend' | 'frontend';
  level: Exclude<Level, 'all'>;
  event: 'http' | 'service' | 'retention' | 'render';
  area?: string;
  method?: string;
  status?: number;
  durationMs?: number;
  requestId?: string;
};
type LogSnapshot = {
  retentionDays: number;
  folderBytes: number;
  events: SystemEvent[];
  truncated: boolean;
  attention?: { delayedEmails: number; printReview: number; printerOffline: boolean };
};

const labels = { info: 'Info', warn: 'Warning', error: 'Error' };
const eventLabels = { http: 'API request', service: 'Service event', retention: 'Retention updated', render: 'Page error' };
const dates = new Intl.DateTimeFormat('en-NZ', { dateStyle: 'short', timeStyle: 'medium' });

function folderSize(bytes: number) {
  const scale = ['B', 'KiB', 'MiB', 'GiB'];
  const index = Math.min(scale.length - 1, Math.floor(Math.log(Math.max(bytes, 1)) / Math.log(1024)));
  return `${new Intl.NumberFormat('en-NZ', { maximumFractionDigits: 1 }).format(bytes / 1024 ** index)} ${scale[index]}`;
}

export function SystemLogs({ whatsappRevision }: { whatsappRevision: number }) {
  const [snapshot, setSnapshot] = useState<LogSnapshot>();
  const [retention, setRetention] = useState('');
  const [period, setPeriod] = useState(14);
  const [level, setLevel] = useState<Level>('all');
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState<{ error: boolean; message: string }>();

  useEffect(() => {
    const request = new AbortController();
    api.get<LogSnapshot>('/admin/system-logs', { params: { days: period, level }, signal: request.signal })
      .then(({ data }) => {
        if (request.signal.aborted) return;
        setSnapshot(data);
        setRetention(value => value || String(data.retentionDays));
        setLoadError(false);
      })
      .catch(() => { if (!request.signal.aborted) setLoadError(true); })
      .finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => request.abort();
  }, [period, level, revision]);

  useEffect(() => {
    const timer = window.setInterval(() => setRevision(value => value + 1), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  function refresh() {
    setLoading(true);
    setRevision(value => value + 1);
  }

  async function saveRetention(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setNotice(undefined);
    try {
      const { data } = await api.patch<{ retentionDays: number }>('/admin/system-logs/retention', { days: Number(retention) });
      setRetention(String(data.retentionDays));
      setNotice({ error: false, message: `Retention saved for ${data.retentionDays} days.` });
      refresh();
    } catch (error) {
      setNotice({ error: true, message: requestError(error, 'Could not save log retention.') });
    } finally { setSaving(false); }
  }

  async function download() {
    setExporting(true);
    setNotice(undefined);
    try {
      const { data } = await api.get<LogSnapshot>('/admin/system-logs/export', { params: { days: period, level } });
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `brewpoint-system-logs-${Math.min(period, data.retentionDays)}-days.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (data.truncated) setNotice({ error: false, message: 'Downloaded the latest 5,000 matching events. Choose a shorter period for a smaller export.' });
    } catch (error) {
      setNotice({ error: true, message: requestError(error, 'Could not download system logs.') });
    } finally { setExporting(false); }
  }

  return (
    <section className="brew-panel space-y-5 p-4 sm:p-6" aria-labelledby="system-logs-heading">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="system-logs-heading" className="brew-heading">Logs</h2>
          {snapshot && <p className="mt-1 text-sm text-gray-700">Logs folder size <strong>{folderSize(snapshot.folderBytes)}</strong></p>}
        </div>
        <button type="button" className="brew-rail-link min-h-11" disabled={loading} onClick={refresh}>{loading ? 'Loading…' : 'Refresh'}</button>
      </div>
      {snapshot?.attention && (snapshot.attention.delayedEmails > 0 || snapshot.attention.printReview > 0 || snapshot.attention.printerOffline) && (
        <section className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950"
          aria-labelledby="logs-attention-heading">
          <h3 id="logs-attention-heading" className="font-semibold">Needs attention</h3>
          <ul className="space-y-1" aria-live="polite">
            {snapshot.attention.delayedEmails > 0 && <li>{snapshot.attention.delayedEmails} contact emails are delayed. Check email delivery before retrying.</li>}
            {snapshot.attention.printReview > 0 && <li>{snapshot.attention.printReview} kitchen tickets were flagged for review in the past 24 hours. Check the printer before reprinting.</li>}
            {snapshot.attention.printerOffline && <li>Kitchen printing is enabled and the print service last checked in more than 3 minutes ago. Check the café print service.</li>}
          </ul>
        </section>
      )}
      <form className="space-y-2 rounded-lg bg-gray-50 p-4" onSubmit={saveRetention}>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-sm font-medium text-gray-900">Retention in days
            <input type="number" required min={1} max={90} value={retention} disabled={!snapshot || saving}
              onChange={event => setRetention(event.target.value)} className={`${settingInput} max-w-28`} />
          </label>
          <button type="submit" className="brew-button" disabled={!snapshot || saving || !retention || Number(retention) === snapshot.retentionDays}>
            {saving ? 'Saving…' : 'Save retention'}
          </button>
        </div>
        <p className="text-sm text-gray-700">The daily cleanup applies to system activity and WhatsApp history. The folder size includes PM2 process files. Process log rotation is managed separately.</p>
      </form>
      {notice && <p role={notice.error ? 'alert' : 'status'} className={notice.error ? 'text-sm text-red-900' : 'text-sm text-gray-700'}>{notice.message}</p>}
      {loadError && <p role="alert" className="text-sm text-red-900">Could not refresh system activity. Try again.</p>}
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm font-medium text-gray-900">Activity period
          <select className={settingInput} value={period} onChange={event => { setLoading(true); setPeriod(Number(event.target.value)); }}>
            <option value={1}>Last 24 hours</option><option value={7}>Last 7 days</option><option value={14}>Last 14 days</option>
            <option value={30}>Last 30 days</option><option value={90}>Last 90 days</option>
          </select>
        </label>
        <label className="text-sm font-medium text-gray-900">Level
          <select className={settingInput} value={level} onChange={event => { setLoading(true); setLevel(event.target.value as Level); }}>
            <option value="all">All levels</option><option value="error">Errors</option><option value="warn">Warnings</option><option value="info">Info</option>
          </select>
        </label>
        <button type="button" className="brew-rail-link min-h-11" disabled={!snapshot || exporting || loading} onClick={() => void download()}>
          {exporting ? 'Downloading…' : 'Download system logs'}
        </button>
      </div>
      {snapshot && <>
        {period > snapshot.retentionDays && <p className="text-sm text-gray-700">Showing up to {snapshot.retentionDays} retained days.</p>}
        {snapshot.truncated && <p className="text-sm text-gray-700">Showing the latest 100 matching events.</p>}
        {snapshot.events.length ? <ul className="divide-y divide-gray-200 rounded-lg border border-gray-200" aria-label="System activity">
          {snapshot.events.map((entry, index) => <li key={entry.requestId || `${entry.at}-${index}`} className="space-y-1 p-3 text-sm">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <strong className={entry.level === 'error' ? 'text-red-900' : entry.level === 'warn' ? 'text-amber-950' : 'text-gray-900'}>{labels[entry.level]}</strong>
              <time dateTime={entry.at} className="text-gray-700">{dates.format(new Date(entry.at))}</time>
              <span className="text-gray-700">{entry.source === 'frontend' ? 'Web app' : 'Backend'}</span>
              <span className="text-gray-700">{eventLabels[entry.event]}</span>
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-xs text-gray-700">
              {entry.method && <span>{entry.method}</span>}{entry.area && <span className="break-all">{entry.area}</span>}
              {entry.status !== undefined && <span>HTTP {entry.status}</span>}
              {entry.durationMs !== undefined && <span>{entry.durationMs} ms</span>}
              {entry.requestId && <span className="break-all">Request {entry.requestId}</span>}
            </div>
          </li>)}
        </ul> : <p role="status" className="rounded-lg bg-gray-50 p-4 text-sm text-gray-700">No matching events in this period.</p>}
      </>}
      <WhatsAppDiagnostics revision={whatsappRevision + revision} />
    </section>
  );
}
