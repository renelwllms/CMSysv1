'use client';

import { useState } from 'react';
import type { OrderPaymentMethod } from '@/services/orders.service';

import type { Order } from '@/types';
import { balanceDue, calculateCash } from '@/lib/cash';
import { formatCurrency } from '@/lib/currency';
import { CashTender } from './CashTender';

export function CashSummary({ order, currency }: { order: Order; currency: string }) {
  if (order.paymentStatus !== 'PAID') return null;
  const payment = order.payments?.find(item => item.status === 'PAID' && item.changeDue != null);
  if (payment?.cashTendered == null || payment.changeDue == null) return null;
  return (
    <div className="tabular-nums" role="status">
      <p>Cash tendered {formatCurrency(payment.cashTendered, currency)}</p>
      <strong>Change due {formatCurrency(payment.changeDue, currency)}</strong>
    </div>
  );
}

export function OrderPaymentControl({
  order,
  currency,
  onPay,
  disabled,
  buttonClassName,
  children,
  fixedMethod,
}: {
  order: Order;
  currency: string;
  onPay: (method: OrderPaymentMethod, cashTendered?: number) => void;
  disabled: boolean;
  buttonClassName: string;
  children: React.ReactNode;
  fixedMethod?: OrderPaymentMethod;
}) {
  const [selectedMethod, setMethod] = useState<OrderPaymentMethod | ''>('');

  const method = fixedMethod ?? selectedMethod;
  const [verified, setVerified] = useState(false);
  const [received, setReceived] = useState('');
  const verifyTransfer = fixedMethod && fixedMethod !== 'CASH';
  const [input, setInput] = useState('');
  const due = balanceDue(order);
  const cash = calculateCash(input, due);

  return (
    <div className="space-y-2">
      {(!order.customerPhone || order.consentStatus !== 'GRANTED') &&
        <p className="text-sm">No WhatsApp receipt. A mobile number and customer consent are required.</p>}
      <select
        aria-label="Payment method"
        value={method}
        onChange={(event) => {
          setMethod(event.target.value as OrderPaymentMethod | '');
          setInput('');
        }}
        disabled={disabled || !!fixedMethod}
        className="min-h-11 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-gray-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
      >
        <option value="">Select payment method</option>
        <option value="CASH">Cash</option>
        <option value="QRIS">QRIS</option>
        <option value="BANK_TRANSFER">Bank transfer</option>
      </select>
      {verifyTransfer && <>
        <label className="grid gap-1">Amount received
          <input className="pos-field" type="number" min="0" step="0.01" disabled={disabled}
            value={received} onChange={event => setReceived(event.target.value)} />
        </label>
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={verified} disabled={disabled} onChange={event => setVerified(event.target.checked)} />
          I verified the funds in the merchant account.
        </label>
      </>}
      {method === 'CASH' && (
        <CashTender value={input} onChange={setInput} due={due} currency={currency}
          disabled={disabled} difference={cash.difference} />
      )}
      <button
        type="button"
        disabled={disabled || !method || (verifyTransfer && (!verified || !received || Number(received) !== due)) || (method === 'CASH' && cash.tender === undefined)}
        onClick={() => method && onPay(method, method === 'CASH' ? cash.tender : undefined)}
        className={buttonClassName}
      >
        {children}
      </button>
    </div>
  );
}
