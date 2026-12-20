'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { requestError, settingInput } from '@/components/AccountSecurity';
import { useAuth } from '@/contexts/AuthContext';
import { useSocket } from '@/contexts/SocketContext';
import api from '@/lib/axios';

type Message = {
  id: string;
  direction: 'INBOUND' | 'OUTBOUND';
  body: string | null;
  kind: string;
  state: string;
  occurredAt: string;
};
type Conversation = {
  id: string;
  customerName: string | null;
  customerWaId: string;
  lastActivityAt: string;
  lastMessage: Message | null;
};
type Thread = {
  id: string;
  customerName: string | null;
  customerWaId: string;
  replyUntil: string;
  enabled: boolean;
  messages: Message[];
  older: string | null;
};
type Inbox = { configured: boolean; enabled: boolean; conversations: Conversation[] };

const date = new Intl.DateTimeFormat('en-NZ', { dateStyle: 'short', timeStyle: 'short' });
const kindLabels: Record<string, string> = {
  image: 'Photo', video: 'Video', audio: 'Audio', document: 'Document', sticker: 'Sticker',
  location: 'Location', contacts: 'Contact card', reaction: 'Reaction',
};

const titleFor = (person: Pick<Thread, 'customerName' | 'customerWaId'>) => person.customerName || `+${person.customerWaId}`;
const labelFor = (message: Message) => message.body || kindLabels[message.kind] || 'WhatsApp message';

function replyState(message: Message, now: number) {
  if (message.state === 'ACCEPTED') return 'Accepted by Meta';
  if (message.state === 'FAILED') return 'Send failed';
  if (message.state === 'UNKNOWN' || now - Date.parse(message.occurredAt) > 45_000) return 'Send unconfirmed';
  return 'Sending…';
}

function useInboxRefresh(load: (signal: AbortSignal) => Promise<void>, enabled = true, delay = 0, revision = 0) {
  const { socket } = useSocket();

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let loading = false;
    let queued = false;
    let timer: number;

    async function refresh() {
      if (controller.signal.aborted) return;
      window.clearTimeout(timer);
      if (loading) {
        queued = true;
        return;
      }
      loading = true;
      try {
        do {
          queued = false;
          await load(controller.signal);
        } while (queued && !controller.signal.aborted);
      } finally {
        loading = false;
        if (!controller.signal.aborted) {
          timer = window.setTimeout(refresh, socket?.connected ? 15_000 : 5_000);
        }
      }
    }

    function refreshVisible() {
      if (document.visibilityState === 'visible') void refresh();
    }

    timer = window.setTimeout(refresh, delay);
    socket?.on('whatsapp:inboxChanged', refresh);
    socket?.on('connect', refresh);
    socket?.on('disconnect', refresh);
    document.addEventListener('visibilitychange', refreshVisible);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      socket?.off('whatsapp:inboxChanged', refresh);
      socket?.off('connect', refresh);
      socket?.off('disconnect', refresh);
      document.removeEventListener('visibilitychange', refreshVisible);
    };
  }, [delay, enabled, load, revision, socket]);
}

function ConversationThread({ id, close, onReply }: { id: string; close: () => void; onReply: () => void }) {
  const [thread, setThread] = useState<Thread>();
  const [older, setOlder] = useState<Message[]>([]);
  const [olderCursor, setOlderCursor] = useState<string | null>();
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [now, setNow] = useState(Date.now);
  const clientId = useRef<string | null>(null);
  const log = useRef<HTMLDivElement>(null);
  const follow = useRef(true);

  const loadThread = useCallback(async (signal: AbortSignal) => {
    try {
      const { data } = await api.get<Thread>(`/whatsapp/inbox/${id}`, { signal });
      if (signal.aborted) return;
      setThread(data);
      setNow(Date.now());
      setError('');
    } catch {
      if (!signal.aborted) setError('Could not load this conversation. BrewPoint will try again.');
    }
  }, [id]);
  useInboxRefresh(loadThread);

  const latestId = thread?.messages.at(-1)?.id;
  useEffect(() => {
    const panel = log.current;
    if (panel && follow.current) panel.scrollTop = panel.scrollHeight;
  }, [latestId]);

  async function loadOlder() {
    const cursor = olderCursor === undefined ? thread?.older : olderCursor;
    if (!cursor) return;
    setLoadingOlder(true);
    try {
      const panel = log.current;
      const height = panel?.scrollHeight || 0;
      const { data } = await api.get<Thread>(`/whatsapp/inbox/${id}`, { params: { before: cursor } });
      follow.current = false;
      setOlder(messages => [...data.messages, ...messages]);
      setOlderCursor(data.older);
      requestAnimationFrame(() => { if (panel) panel.scrollTop += panel.scrollHeight - height; });
    } catch { setNotice('Could not load older messages. Try again.'); }
    finally { setLoadingOlder(false); }
  }

  const canReply = !!thread?.enabled && Date.parse(thread.replyUntil) > now;
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft.trim() || sending || !canReply) return;
    setSending(true);
    setNotice('');
    clientId.current ??= crypto.randomUUID();
    try {
      const { data } = await api.post<Message>(`/whatsapp/inbox/${id}/replies`, { text: draft, clientId: clientId.current });
      follow.current = true;
      setThread(current => current && {
        ...current, messages: [...current.messages.filter(message => message.id !== data.id), data],
      });
      setDraft('');
      clientId.current = null;
      if (data.state === 'FAILED') setNotice('Meta rejected the reply. An administrator can check WhatsApp diagnostics.');
      if (data.state === 'UNKNOWN') setNotice('Meta acceptance is unconfirmed. Check the conversation before sending again.');
      onReply();
    } catch (err) {
      setNotice(requestError(err, 'Could not confirm the send. You can retry this reply.'));
    } finally {
      setSending(false);
      setNow(Date.now());
    }
  }

  const visible = [...new Map([...older, ...(thread?.messages ?? [])].map(message => [message.id, message])).values()]
    .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.id.localeCompare(b.id));
  const canLoadOlder = Boolean(olderCursor === undefined ? thread?.older : olderCursor);
  return (
    <section className="brew-panel min-w-0 overflow-hidden" aria-label="WhatsApp conversation">
      <header className="flex items-center gap-3 border-b border-gray-200 p-4">
        <button type="button" className="brew-rail-link min-h-11 lg:hidden" onClick={close}>Back</button>
        {thread && <div className="min-w-0">
          <h2 className="break-words text-lg font-semibold text-gray-900">{titleFor(thread)}</h2>
          {thread.customerName && <p className="text-sm text-gray-600">+{thread.customerWaId}</p>}
        </div>}
      </header>
      {error && <p role="alert" className="p-4 text-sm text-red-900">{error}</p>}
      {!thread && !error && <p role="status" className="p-4 text-sm text-gray-700">Loading the conversation…</p>}
      {thread && <>
        <div ref={log} onScroll={() => {
          const panel = log.current;
          if (panel) follow.current = panel.scrollHeight - panel.clientHeight - panel.scrollTop < 100;
        }} className="max-h-[52vh] min-h-56 overflow-y-auto bg-gray-50 p-4">
          {canLoadOlder && <button type="button" className="brew-rail-link mb-3 min-h-11" disabled={loadingOlder} onClick={() => void loadOlder()}>
            {loadingOlder ? 'Loading…' : 'Load older messages'}
          </button>}
          <ol className="flex flex-col gap-3" aria-label="Messages">
            {visible.map(message => {
              const sent = message.direction === 'OUTBOUND';
              return <li key={message.id} className={`max-w-[90%] space-y-1 rounded-xl border px-3 py-2 text-sm text-gray-900 ${sent
                ? 'self-end border-emerald-200 bg-emerald-50' : 'self-start border-gray-200 bg-white'}`}>
                {message.kind !== 'text' && <p className="font-semibold">{kindLabels[message.kind] || 'WhatsApp message'}</p>}
                {message.body && <p className="break-words whitespace-pre-wrap">{message.body}</p>}
                <div className="flex flex-wrap gap-x-2 text-xs text-gray-700">
                  <time dateTime={message.occurredAt}>{date.format(new Date(message.occurredAt))}</time>
                  {sent && <span>{replyState(message, now)}</span>}
                </div>
              </li>;
            })}
          </ol>
        </div>
        <form className="space-y-2 border-t border-gray-200 p-4" onSubmit={send}>
          {!canReply && <p className="text-sm text-gray-700">{thread.enabled
            ? 'The 24-hour reply window has closed. A new message from the customer will reopen it.'
            : 'WhatsApp messaging is turned off.'}</p>}
          <label htmlFor="whatsapp-reply" className="text-sm font-medium text-gray-900">Reply</label>
          <textarea id="whatsapp-reply" className={settingInput} rows={3} maxLength={4096} value={draft}
            onChange={event => { setDraft(event.target.value); clientId.current = null; }}
            disabled={!canReply || sending} />
          <div className="flex items-center justify-between gap-3">
            {canReply && <p className="text-xs text-gray-700">Reply window closes {date.format(new Date(thread.replyUntil))}</p>}
            <button type="submit" className="brew-button ml-auto" disabled={!canReply || !draft.trim() || sending}>
              {sending ? 'Sending…' : 'Send reply'}
            </button>
          </div>
          {notice && <p role="status" className="text-sm text-gray-800">{notice}</p>}
        </form>
      </>}
    </section>
  );
}

export default function WhatsAppInboxPage() {
  const { user, isLoading } = useAuth();
  const router = useRouter();
  const [inbox, setInbox] = useState<Inbox>();
  const [selected, setSelected] = useState<string>();
  const [search, setSearch] = useState('');
  const [error, setError] = useState(false);
  const [replyRevision, setReplyRevision] = useState(0);
  const authorized = Boolean(user && user.role !== 'KITCHEN');

  useEffect(() => {
    if (!isLoading && !user) router.replace('/login');
  }, [isLoading, user, router]);

  const loadInbox = useCallback(async (signal: AbortSignal) => {
    try {
      const { data } = await api.get<Inbox>('/whatsapp/inbox', { signal, params: { search } });
      if (signal.aborted) return;
      setInbox(data);
      setError(false);
    } catch {
      if (!signal.aborted) setError(true);
    }
  }, [search]);
  useInboxRefresh(loadInbox, authorized, search ? 250 : 0, replyRevision);

  return (
    <main className="brew-content space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="brew-heading">WhatsApp inbox</h1>
        {user?.role === 'ADMIN' && <Link className="brew-rail-link min-h-11" href="/dashboard/settings">WhatsApp settings</Link>}
      </header>
      {isLoading && <p role="status">Loading…</p>}
      {!isLoading && user?.role === 'KITCHEN' && <p>Staff access is required to open the inbox.</p>}
      {authorized && <>
        {error && <p role="alert" className="text-sm text-red-900">Could not refresh the inbox. BrewPoint will try again.</p>}
        {inbox && !inbox.configured && <p className="brew-panel p-4">Connect a WhatsApp Business account in Settings to receive messages.</p>}
        {inbox && !inbox.enabled && inbox.configured && <p className="brew-panel p-4">WhatsApp messaging is turned off.</p>}
        <div className="grid gap-4 lg:grid-cols-[minmax(15rem,21rem)_minmax(0,1fr)]">
          <aside className={`brew-panel min-w-0 p-3 ${selected ? 'hidden lg:block' : ''}`} aria-label="WhatsApp conversations">
            <label htmlFor="whatsapp-search" className="mb-1 block text-sm font-medium text-gray-900">Find a conversation</label>
            <input id="whatsapp-search" type="search" className={settingInput} maxLength={120}
              placeholder="Name or number" value={search} onChange={event => setSearch(event.target.value)} />
            {!inbox && !error && <p role="status" className="p-3 text-sm text-gray-700">Loading conversations…</p>}
            {inbox && !inbox.conversations.length && <p className="p-3 text-sm text-gray-700">
              {search ? 'No matching conversations.' : 'New WhatsApp messages will appear here.'}
            </p>}
            <ul className="mt-2 divide-y divide-gray-200">
              {inbox?.conversations.map(item => <li key={item.id}>
                <button type="button" aria-pressed={selected === item.id}
                  className={`block min-h-11 w-full rounded-lg px-3 py-2 text-left hover:bg-gray-100 ${selected === item.id ? 'bg-emerald-50' : ''}`}
                  onClick={() => setSelected(item.id)}>
                  <span className="block truncate font-semibold text-gray-900">{titleFor(item)}</span>
                  {item.lastMessage && <span className="block truncate text-sm text-gray-700">{labelFor(item.lastMessage)}</span>}
                  <time className="text-xs text-gray-600" dateTime={item.lastActivityAt}>{date.format(new Date(item.lastActivityAt))}</time>
                </button>
              </li>)}
            </ul>
          </aside>
          {selected ? <ConversationThread key={selected} id={selected} close={() => setSelected(undefined)}
            onReply={() => setReplyRevision(value => value + 1)} />
            : <p className="brew-panel hidden p-5 text-gray-700 lg:block">Select a conversation to read and reply.</p>}
        </div>
      </>}
    </main>
  );
}
