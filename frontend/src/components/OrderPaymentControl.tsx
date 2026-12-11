'use client';

import { useState } from 'react';
import type { OrderPaymentMethod } from '@/services/orders.service';

export function OrderPaymentControl({
  onPay,
  disabled,
  buttonClassName,
  children,
}: {
  onPay: (method: OrderPaymentMethod) => void;
  disabled: boolean;
  buttonClassName: string;
  children: React.ReactNode;
}) {
  const [method, setMethod] = useState<OrderPaymentMethod | ''>('');

  return (
    <div className="space-y-2">
      <select
        aria-label="Payment method"
        value={method}
        onChange={(event) => setMethod(event.target.value as OrderPaymentMethod | '')}
        disabled={disabled}
        className="min-h-11 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-gray-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
      >
        <option value="">Select payment method</option>
        <option value="CASH">Cash</option>
        <option value="QRIS">QRIS</option>
        <option value="BANK_TRANSFER">Bank transfer</option>
      </select>
      <button
        type="button"
        disabled={disabled || !method}
        onClick={() => method && onPay(method)}
        className={buttonClassName}
      >
        {children}
      </button>
    </div>
  );
}
