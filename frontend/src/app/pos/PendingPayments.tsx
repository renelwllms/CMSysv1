'use client';

import { useEffect, useState } from 'react';
import { ModalDialog } from '@/components/ModalDialog';
import { OrderPaymentControl } from '@/components/OrderPaymentControl';
import api from '@/lib/axios';
import { balanceDue } from '@/lib/cash';
import { methods, paymentError } from '@/lib/checkout';
import { formatCurrency } from '@/lib/currency';
import { ordersService, type OrderPaymentMethod } from '@/services/orders.service';
import { OrderStatus, PaymentStatus, type Order } from '@/types';

const closed = [OrderStatus.REJECTED, OrderStatus.CANCELLED, OrderStatus.EXPIRED];

export function PendingPayments({ currency, onDismiss, onUpdated }: {
  currency: string; onDismiss: () => void; onUpdated: (order: Order) => void;
}) {
  const [rows, setRows] = useState<Order[]>([]);
  const [search, setSearch] = useState('');
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<{ url: string; pdf: boolean }>();
  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview.url);
  }, [preview]);
  const [selected, setSelected] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setError('');
      try {
        const batches = await Promise.all([PaymentStatus.PENDING, PaymentStatus.PARTIAL].map(status =>
          ordersService.getAll(undefined, status, controller.signal)));
        if (!controller.signal.aborted) {
          const unique = new Map(batches.flat().map(row => [row.id, row]));
          setRows([...unique.values()].filter(row => !closed.includes(row.status))
            .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)));
        }
      } catch {
        if (!controller.signal.aborted) setError('Could not load pending payments. Refresh to try again.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [revision]);

  async function viewProof(proof: NonNullable<Order['checkoutProofs']>[number]) {
    setBusy(true);
    setError('');
    try {
      const { data } = await api.get<Blob>('/checkout/cashier/proofs/' + proof.id, { responseType: 'blob' });
      setPreview({ url: URL.createObjectURL(data), pdf: proof.mime === 'application/pdf' });
    } catch {
      setError('Could not open the payment proof.');
    } finally {
      setBusy(false);
    }
  }

  async function rejectProof(order: Order) {
    setBusy(true);
    setError('');
    try {
      await api.patch('/checkout/cashier/orders/' + order.id + '/reject', { reason: reason.trim() });
      setNotice(order.orderNumber + ' · Payment proof rejected');
      setSelected('');
      setRevision(value => value + 1);
    } catch (err) {
      setError(paymentError(err, 'Could not reject the payment proof.'));
    } finally {
      setBusy(false);
    }
  }

  async function collect(order: Order, method: OrderPaymentMethod, cashTendered?: number) {
    setBusy(true); setError(''); setNotice('');
    const due = balanceDue(order);
    try {
      if (order.checkoutMethod) {
        await api.patch('/checkout/cashier/orders/' + order.id + '/pay', {
          paymentMethod: method, amount: due, cashTendered,
        });
      } else {
        onUpdated(await ordersService.markAsPaid(order.id, method, cashTendered));
      }
      setRows(current => current.filter(row => row.id !== order.id));
      setSelected('');
      const change = cashTendered == null ? '' : ' · Change due ' + formatCurrency(cashTendered - due, order.checkoutMethod ? 'IDR' : currency);
      setNotice(order.orderNumber + ' paid' + change);
      if (order.checkoutMethod) {
        const updated = await ordersService.getById(order.id).catch(() => undefined);
        if (updated) onUpdated(updated);
      }
    } catch (err) {
      setError(paymentError(err, 'Could not confirm payment. Refresh to check the order before retrying.'));
    } finally { setBusy(false); }
  }

  async function approve(order: Order) {
    setBusy(true); setError(''); setNotice('');
    try {
      const updated = await ordersService.approve(order.id);
      onUpdated(updated);
      setRows(current => current.map(row => row.id === updated.id ? updated : row));
    } catch (err) { setError(paymentError(err, 'Could not approve this order.')); }
    finally { setBusy(false); }
  }

  const query = search.trim().toLowerCase();
  const results = rows.filter(order => [order.orderNumber, order.customerName, order.table?.tableNumber]
    .some(value => value?.toLowerCase().includes(query)));

  return <ModalDialog title="Pending Payments" onDismiss={onDismiss} dismissDisabled={busy}>
    <div className="pos-lookup-form">
      <input type="search" className="pos-field" aria-label="Search pending payments" placeholder="Order, customer or table"
        disabled={busy} value={search} onChange={event => setSearch(event.target.value)} />
      <button className="pos-button" disabled={busy || loading} onClick={() => setRevision(value => value + 1)}>Refresh</button>
    </div>
    {error && <p role="alert" className="pos-error mt-2">{error}</p>}
    {notice && <p role="status" className="mt-2">{notice}</p>}
    {loading ? <p role="status">Loading orders…</p> : <>
      {!rows.length && !error && <p className="mt-3">No orders awaiting payment.</p>}
      {rows.length > 0 && !results.length && <p className="mt-3">No matching orders.</p>}
      <ul className="mt-3 space-y-3">{results.map(order => {
        const expanded = selected === order.id;
        const unit = order.checkoutMethod ? 'IDR' : currency;
        return <li key={order.id}>
          <button type="button" className="pos-button pos-lookup-result w-full" aria-expanded={expanded} disabled={busy}
            onClick={() => { setSelected(expanded ? '' : order.id); setReason(''); setError(''); setNotice(''); }}>
            <span className="min-w-0 break-words text-left"><strong className="block">{order.orderNumber}</strong>
              {order.customerName}{order.table && ' · Table ' + order.table.tableNumber}
              <span className="pos-muted block text-sm">
                {order.checkoutMethod ? 'QR · ' + methods[order.checkoutMethod].en : order.source === 'QR' ? 'QR' : 'Cashier'}
                {!!order.checkoutProofs?.length && ' · Proof awaiting review'}
                {order.paymentStatus === PaymentStatus.PARTIAL && ' · Partially paid'}
              </span>
            </span>
            <strong>{formatCurrency(balanceDue(order), unit)}</strong>
          </button>
          {expanded && <div className="mt-2 space-y-3">
            {order.orderItems?.map(item => <p key={item.id}>{item.quantity} × {item.menuItem?.name} {item.sizeLabel}</p>)}
            {!!order.checkoutProofs?.length && <>
              {order.checkoutProofs.map((proof, index) =>
                <button key={proof.id} className="pos-button" disabled={busy} onClick={() => void viewProof(proof)}>
                  View {proof.source} proof {index + 1}
                </button>)}
              <details>
                <summary className="cursor-pointer py-2">Reject payment proof</summary>
                <label className="grid gap-2">Reason for rejection
                  <textarea className="pos-field" maxLength={300} value={reason} disabled={busy}
                    onChange={event => setReason(event.target.value)} />
                </label>
                <button className="pos-button" disabled={busy || !reason.trim()} onClick={() => void rejectProof(order)}>
                  Reject all pending proofs for this order
                </button>
              </details>
            </>}
            {order.status === OrderStatus.PENDING_APPROVAL ?
              <button className="pos-button" disabled={busy} onClick={() => void approve(order)}>Approve order</button> :
              <OrderPaymentControl order={order} currency={unit} disabled={busy}
                fixedMethod={order.checkoutMethod ?? undefined}
                onPay={(method, tender) => void collect(order, method, tender)} buttonClassName="pos-button pos-primary w-full">
                {busy ? 'Recording payment…' : 'Mark paid'}
              </OrderPaymentControl>}
          </div>}
        </li>;
      })}</ul>
    </>}
    {preview && <ModalDialog title="Payment proof" onDismiss={() => setPreview(undefined)}>
      {preview.pdf ? <a className="pos-button" href={preview.url} download="payment-proof.pdf">Download payment PDF</a>
        : <img src={preview.url} alt="Payment proof" className="mx-auto max-h-[70dvh] object-contain" />}
    </ModalDialog>}
  </ModalDialog>;
}
