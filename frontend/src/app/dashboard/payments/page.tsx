'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { CashTender } from '@/components/CashTender';
import { calculateCash } from '@/lib/cash';
import api from '@/lib/axios';
import { brandAsset, countdown, methods, paymentError, type CheckoutConfig, type Method } from '@/lib/checkout';
import { formatCurrency } from '@/lib/currency';
import { ModalDialog } from '@/components/ModalDialog';
import { useSocket } from '@/contexts/SocketContext';
import { useCheckoutSound } from '@/hooks/useCheckoutSound';

type Item = { id: string; quantity: number; sizeLabel?: string; notes?: string; subtotal: string;
  productSnapshot: { name: string; modifiers: { label: string }[] } };
type Proof = { id: string; source: string; mime: string; status: string };
type Row = {
  id: string; orderNumber: string; customerName: string; table?: { tableNumber: string }; checkoutMethod: Method;
  status: string; paymentStatus: string; createdAt: string; totalAmount: string; expiresAt: string;
  notes?: string; consentStatus?: string; cashierName?: string; checkoutSubtotal: string; checkoutTax: string; checkoutService: string; checkoutDiscount: string;
  proofReviewUntil?: string; checkoutProofs: Proof[]; orderItems: Item[]; receiptNumber?: string;
  checkoutMessages: { kind: string; status: string }[];
  payments: { amount: string; cashTendered?: string; changeDue?: string; paidAt?: string }[];
};
type Unassigned = Proof & { candidates: Pick<Row, 'id' | 'orderNumber' | 'table' | 'customerName'>[] };
type Queue = { rows: Row[]; serverTime: string; unassigned: Unassigned[] };
type Audit = { id: string; action: string; actorId?: string; createdAt: string; detail?: { reason?: string } };
type Tab = 'awaiting' | 'review' | 'paid' | 'closed';
const tabs: Record<Tab, string> = {
  awaiting: 'Awaiting Payment', review: 'Payment Verification Required', paid: 'Paid Orders', closed: 'Expired and Cancelled Orders',
};
const proofPending = (order: Row) => order.checkoutProofs.some(proof => proof.status === 'PENDING');
const money = (value: string | number) => formatCurrency(Number(value), 'IDR');
const date = (value: string) => new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jakarta', dateStyle: 'short', timeStyle: 'short',
}).format(new Date(value)) + ' WIB';

function Payments() {
  const [queue, setQueue] = useState<Queue>({ rows: [], serverTime: '', unassigned: [] });
  const [tab, setTab] = useState<Tab>('awaiting');
  const [search, setSearch] = useState('');
  const [method, setMethod] = useState('');
  const [before, setBefore] = useState('');
  const [config, setConfig] = useState<CheckoutConfig>();
  const [selected, setSelected] = useState<Row>();
  const [preview, setPreview] = useState<{ url: string; type: string }>();
  const [audit, setAudit] = useState<Audit[]>();
  const [amount, setAmount] = useState('');
  const [tender, setTender] = useState('');
  const [reason, setReason] = useState('');
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loadFailed, setLoadFailed] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [offset, setOffset] = useState(0);
  const sound = useCheckoutSound();
  const query = useSearchParams();
  const reference = query.get('order');
  const { socket } = useSocket();
  const seen = useRef<Set<string>>(null);
  const focused = useRef(false);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const { data } = await api.get<Queue>('/checkout/cashier/orders', {
      params: { search, method, before: before || undefined, tab }, signal, timeout: 8000,
    });
    if (signal?.aborted) return;
    const keys = new Set(data.rows.flatMap(row => [row.id, ...row.checkoutProofs.map(proof => proof.id)]));
    data.unassigned.forEach(proof => keys.add(proof.id));
    if (!socket?.connected && config?.cashierSound && seen.current && [...keys].some(key => !seen.current?.has(key))) sound.play();
    seen.current = keys;
    setQueue(data);
    setOffset(Date.parse(data.serverTime) - Date.now());
    setLoadFailed(false);
  }, [search, method, before, tab, config?.cashierSound, sound.play, socket]);

  useEffect(() => { void api.get<CheckoutConfig>('/checkout/config').then(({ data }) => setConfig(data), () => {}); }, []);
  useEffect(() => { if (reference) setSearch(reference); }, [reference]);
  useEffect(() => {
    seen.current = null;
    const controller = new AbortController();
    const load = () => void refresh(controller.signal).catch(() => { if (!controller.signal.aborted) setLoadFailed(true); });
    const initial = setTimeout(load, 200);
    const poll = setInterval(load, 5000);
    const clock = setInterval(() => setNow(Date.now()), 1000);
    const events = ['order:created', 'order:updated', 'order:statusChanged', 'order:paymentUpdated'];
    events.forEach(event => socket?.on(event, load));
    const alert = () => { if (config?.cashierSound) sound.play(); };
    socket?.on('checkout:alert', alert);
    return () => { controller.abort(); clearTimeout(initial); clearInterval(poll); clearInterval(clock);
      socket?.off('checkout:alert', alert);
      events.forEach(event => socket?.off(event, load)); };
  }, [refresh, socket, config?.cashierSound, sound.play]);
  useEffect(() => {
    if (selected?.id) void api.post('/checkout/cashier/orders/' + selected.id + '/view').catch(() => {});
  }, [selected?.id]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);
  useEffect(() => {
    if (!reference || focused.current) return;
    const match = queue.rows.find(row => row.orderNumber === reference);
    if (match) { setSelected(match); focused.current = true; }
  }, [queue.rows, reference]);

  const order = selected && (queue.rows.find(row => row.id === selected.id) ?? selected);
  const cash = calculateCash(tender, Number(order?.totalAmount));
  const payAction = async (action: string, body?: Record<string, unknown>) => {
    if (!order || busy) return;
    setError(''); setNotice(''); setBusy(true);
    try {
      if (action === 'resend') await api.post('/checkout/cashier/orders/' + order.id + '/resend');
      else await api.patch('/checkout/cashier/orders/' + order.id + '/' + action, body);
      await refresh();
      setConfirmCancel(false); setReason(''); setVerified(false);
      setNotice(action === 'pay' && order.checkoutMethod === 'CASH' && cash.difference !== null
        ? order.orderNumber + ' paid · Change due ' + money(cash.difference)
        : 'Saved');
      if (['pay', 'cancel', 'reject'].includes(action)) {
        setSelected(undefined);
        setBefore('');
        if (action === 'pay') setTab('paid');
        if (action === 'cancel') setTab('closed');
      }
    } catch (err) { setError(paymentError(err, 'Could not save the change. Check the connection and retry.')); }
    finally { setBusy(false); }
  };
  const open = (row: Row) => {
    setSelected(row); setAmount('');
    setTender(''); setReason(''); setVerified(false); setError(''); setAudit(undefined); setConfirmCancel(false);
  };
  const viewProof = async (proof: Proof) => {
    try {
      const { data } = await api.get<Blob>('/checkout/cashier/proofs/' + proof.id, { responseType: 'blob' });
      setPreview({ url: URL.createObjectURL(data), type: proof.mime });
    } catch { setError('Could not open the payment evidence.'); }
  };
  const printReceipt = () => {
    if (!order?.receiptNumber) return;
    const printTab = window.open('', '_blank', 'width=400,height=620');
    if (!printTab) { setError('Allow the print window and try again.'); return; }
    const doc = printTab.document;
    doc.title = order.receiptNumber;
    const pre = doc.createElement('pre');
    pre.style.cssText = 'width:72mm;white-space:pre-wrap;font:12px monospace';
    const payment = order.payments[0];
    pre.textContent = [config?.businessName, config?.businessAddress, config?.businessWhatsApp,
      'LUNAS / PAID', order.receiptNumber, order.orderNumber, order.customerName, 'Meja ' + (order.table?.tableNumber ?? '—'),
      payment?.paidAt && date(payment.paidAt), order.cashierName, methods[order.checkoutMethod].id,
      ...order.orderItems.map(item => `${item.quantity} × ${item.productSnapshot.name} ${money(item.subtotal)}`),
      'Subtotal ' + money(order.checkoutSubtotal), 'Diskon ' + money(order.checkoutDiscount),
      'Pajak ' + money(order.checkoutTax), 'Layanan ' + money(order.checkoutService),
      'Total ' + money(order.totalAmount), payment?.amount && 'Dibayar ' + money(payment.amount),
      payment?.cashTendered && 'Tunai ' + money(payment.cashTendered),
      payment?.changeDue && 'Kembalian ' + money(payment.changeDue),
    ].filter(Boolean).join('\n');
    const print = () => { printTab.focus(); printTab.print(); };
    if (config?.logoUrl) {
      const logo = doc.createElement('img');
      logo.style.cssText = 'max-width:60mm;max-height:25mm';
      logo.onload = logo.onerror = print;
      doc.body.append(logo, pre);
      logo.src = brandAsset(config.logoUrl);
    } else {
      doc.body.append(pre);
      print();
    }
  };

  return <main className="brew-main space-y-5 p-4 sm:p-6">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="brew-heading">QR Payments</h1>
      {config?.cashierSound && <button className="brew-button brew-button--secondary" disabled={sound.listening} onClick={sound.enable}>
        {sound.listening ? 'Alerts on' : 'Enable sound alerts'}
      </button>}
    </header>
    <div className="flex flex-wrap gap-2" aria-label="Payment queues">
      {(Object.keys(tabs) as Tab[]).map(key => <button key={key} aria-pressed={tab === key}
        className={`brew-button ${tab === key ? '' : 'brew-button--secondary'}`} onClick={() => { setTab(key); setBefore(''); }}>
        {tabs[key]}
      </button>)}
    </div>
    <div className="flex flex-wrap gap-3">
      <label className="grid gap-1">Search orders
        <input className="brew-input min-h-11 rounded border px-3" placeholder="Order number, customer or table" value={search}
          onChange={event => { setSearch(event.target.value); setBefore(''); }} />
      </label>
      <label className="grid gap-1">Payment method
        <select className="brew-input min-h-11 rounded border px-3" value={method} onChange={event => { setMethod(event.target.value); setBefore(''); }}>
          <option value="">All methods</option>
          {Object.entries(methods).map(([key, label]) => <option key={key} value={key}>{label.en}</option>)}
        </select>
      </label>
    </div>
    {loadFailed && <p role="alert">Could not refresh payments. Retrying…</p>}
    {notice && <p role="status">{notice}</p>}
    {error && !selected && <p role="alert">{error}</p>}
    {tab === 'review' && queue.unassigned.length > 0 && <section className="brew-panel space-y-3 p-4">
      <h2 className="text-lg font-bold">WhatsApp evidence awaiting assignment</h2>
      {queue.unassigned.map(proof => <div key={proof.id} className="flex flex-wrap gap-3 border-t pt-3">
        <button className="brew-button brew-button--secondary" onClick={() => void viewProof(proof)}>View proof</button>
        <label>Match to order
          <select className="ml-2 min-h-11 rounded border p-2" disabled={!proof.candidates.length || busy} value=""
            onChange={async event => {
              const orderId = event.target.value;
              if (!orderId) return;
              setBusy(true); setError('');
              try { await api.patch('/checkout/cashier/proofs/' + proof.id + '/assign', { orderId }); await refresh(); }
              catch (err) { setError(paymentError(err, 'Could not assign payment evidence.')); }
              finally { setBusy(false); }
            }}>
            <option value="">{proof.candidates.length ? 'Select the matching order' : 'No eligible order'}</option>
            {proof.candidates.map(row => <option key={row.id} value={row.id}>
              {row.orderNumber} · {row.customerName} · Table {row.table?.tableNumber}
            </option>)}
          </select>
        </label>
      </div>)}
    </section>}
    <ul className="grid gap-3">
      {queue.rows.map(row => {
        const seconds = Math.ceil((Date.parse(row.expiresAt) - now - offset) / 1000);
        const time = countdown(seconds);
        const review = proofPending(row);
        return <li key={row.id} className="brew-panel flex flex-wrap items-center justify-between gap-4 p-4">
          <div>
            <p className="text-lg font-bold">QR · {row.orderNumber} · {money(row.totalAmount)}</p>
            <p>{row.customerName} · Table {row.table?.tableNumber ?? '—'}</p>
            <p className="text-sm">{date(row.createdAt)} · {methods[row.checkoutMethod].en}</p>
          </div>
          <div>
            <p className="font-semibold">{review && row.status === 'AWAITING_PAYMENT'
              ? row.proofReviewUntil && Date.parse(row.proofReviewUntil) <= now + offset ? 'Review overdue' : 'Proof waiting for review'
              : row.status.replaceAll('_', ' ')}</p>
            {!review && row.status === 'AWAITING_PAYMENT' && <p className={`font-bold tabular-nums ${time.color}`}>Time left · {time.text}</p>}
            {row.checkoutMessages.map(message => <p className="text-sm" key={message.kind}>
              WhatsApp {message.kind === 'ORDER' ? 'order' : message.kind === 'READY' ? 'pickup' : 'receipt'} · {message.status.toLowerCase()}
            </p>)}
          </div>
          <button className="brew-button" onClick={() => open(row)}>View order</button>
        </li>;
      })}
    </ul>
    {!queue.rows.length && !loadFailed && <p>No orders in this queue.</p>}
    {queue.rows.length === 100 && <button className="brew-button" onClick={() => setBefore(queue.rows.at(-1)!.createdAt)}>Older orders</button>}
    {before && <button className="brew-button brew-button--secondary" onClick={() => setBefore('')}>Latest orders</button>}
    {order && !preview && <ModalDialog title={order.orderNumber} onDismiss={() => setSelected(undefined)} dismissDisabled={busy}>
      <div className="space-y-4">
        <p>{order.customerName} · Table {order.table?.tableNumber ?? '—'} · {money(order.totalAmount)}</p>
        <ul className="space-y-2">
          {order.orderItems.map(item => <li key={item.id}>{item.quantity} × {item.productSnapshot.name}
            {[item.sizeLabel, ...item.productSnapshot.modifiers.map(option => option.label), item.notes].filter(Boolean).map((value, i) =>
              <span key={i}> · {value}</span>)}</li>)}
        </ul>
        {order.notes && <p><strong>Order note</strong> {order.notes}</p>}
        {order.checkoutProofs.map(proof => <button className="brew-button brew-button--secondary mr-2" key={proof.id}
          onClick={() => void viewProof(proof)}>View {proof.source} proof · {proof.status.toLowerCase()}</button>)}
        {order.status === 'AWAITING_PAYMENT' && <>
          <label className="grid gap-1">Payment method
            <select className="min-h-11 rounded border p-2" value={order.checkoutMethod} disabled={busy || proofPending(order)}
              onChange={event => { setTender(''); setAmount(''); setVerified(false); void payAction('method', { paymentMethod: event.target.value }); }}>
              {Array.from(new Set([order.checkoutMethod, ...config?.methods ?? []])).map(key => <option key={key} value={key}>{methods[key].en}</option>)}
            </select>
          </label>
          {order.checkoutMethod === 'CASH' ? (
            <CashTender value={tender} onChange={setTender} due={Number(order.totalAmount)}
              currency="IDR" disabled={busy} difference={cash.difference} />
          ) : (
            <label className="grid gap-1">Amount received
              <input className="min-h-11 rounded border px-2" type="number" min="0" step="0.01" value={amount} onChange={event => setAmount(event.target.value)} />
            </label>
          )}
          {order.checkoutMethod !== 'CASH' && <label className="flex min-h-11 items-center gap-3">
            <input type="checkbox" checked={verified} onChange={event => setVerified(event.target.checked)} /> I verified the funds in the merchant account.
          </label>}
          <button className="brew-button" disabled={busy || (order.checkoutMethod === 'CASH' ? cash.tender === undefined : !amount || !verified)}
            onClick={() => void payAction('pay', { paymentMethod: order.checkoutMethod, amount: Number(order.checkoutMethod === 'CASH' ? order.totalAmount : amount),
              ...(order.checkoutMethod === 'CASH' && { cashTendered: cash.tender }) })}>Confirm Payment</button>
          {proofPending(order) ? <div className="space-y-2">
            <label className="grid gap-1">Reason for rejecting the proof
              <textarea className="rounded border p-2" value={reason} maxLength={300} onChange={event => setReason(event.target.value)} />
            </label>
            <button className="brew-button brew-button--secondary" disabled={!reason.trim() || busy}
              onClick={() => void payAction('reject', { reason })}>Reject Payment Proof</button>
          </div> : <button className="brew-button brew-button--secondary ml-2" disabled={busy}
            onClick={() => confirmCancel ? void payAction('cancel') : setConfirmCancel(true)}>
            {confirmCancel ? 'Confirm Cancellation' : 'Cancel Unpaid Order'}
          </button>}
        </>}
        {order.payments[0]?.changeDue != null && <p className="font-semibold tabular-nums">
          Change due {money(order.payments[0].changeDue)}
        </p>}
        {order.receiptNumber && <div className="flex flex-wrap gap-2">
          <button className="brew-button" onClick={printReceipt}>Print Cashier Receipt</button>
          {order.consentStatus === 'GRANTED' && order.checkoutMessages.some(message => message.kind === 'RECEIPT' && ['ACCEPTED', 'DELIVERED', 'READ', 'FAILED', 'SKIPPED'].includes(message.status)) &&
            <button className="brew-button brew-button--secondary" disabled={busy} onClick={() => void payAction('resend')}>Resend WhatsApp Receipt</button>}
        </div>}
        <button className="brew-button brew-button--secondary" onClick={() =>
          void api.get<Audit[]>('/checkout/cashier/orders/' + order.id + '/audit').then(({ data }) => setAudit(data),
            () => setError('Could not load audit history.'))}>View Audit History</button>
        {audit && <ul className="text-sm">{audit.map(event => <li key={event.id}>
          {date(event.createdAt)} · {event.action.replaceAll('_', ' ')} {event.detail?.reason}
        </li>)}</ul>}
        {error && <p role="alert">{error}</p>}
      </div>
    </ModalDialog>}
    {preview && <ModalDialog title="Payment Evidence" onDismiss={() => setPreview(undefined)}>
      {preview.type === 'application/pdf' ? <a href={preview.url} download="payment-proof.pdf" className="brew-button">Download Payment PDF</a>
        : <img src={preview.url} alt="Payment evidence" className="mx-auto max-w-full" />}
    </ModalDialog>}
  </main>;
}

export default function PaymentsPage() {
  return <Suspense fallback={<p role="status">Loading payments…</p>}><Payments /></Suspense>;
}
