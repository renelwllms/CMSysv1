import { useId } from 'react';
import { formatCurrency } from '@/lib/currency';

export function CashTender({ value, onChange, due, currency, difference, disabled }: {
  value: string;
  onChange: (value: string) => void;
  due: number;
  currency: string;
  difference: number | null;
  disabled: boolean;
}) {
  const feedback = useId();
  return (
    <div className="grid gap-1 tabular-nums">
      <label htmlFor={feedback + '-input'} className="text-sm font-medium">Cash tendered</label>
      <div className="flex gap-2">
        <input
          id={feedback + '-input'}
          inputMode="decimal"
          autoComplete="off"
          required
          disabled={disabled}
          value={value}
          onChange={event => onChange(event.target.value)}
          aria-invalid={!!value && (difference === null || difference < 0)}
          aria-describedby={feedback}
          className="min-h-11 min-w-0 flex-1 rounded-lg border px-3 text-base focus-visible:outline-2 focus-visible:outline-brand"
        />
        <button type="button" disabled={disabled} onClick={() => onChange(String(due))}
          className="min-h-11 rounded-lg border px-3 font-medium hover:underline focus-visible:outline-2 focus-visible:outline-brand">
          Exact
        </button>
      </div>
      <p id={feedback} role="status" className="font-semibold">
        {!value ? 'Amount due ' + formatCurrency(due, currency)
          : difference === null ? 'Enter a valid amount up to ' + formatCurrency(99_999_999.99, currency)
          : difference < 0 ? 'Still due ' + formatCurrency(-difference, currency)
          : 'Change due ' + formatCurrency(difference, currency)}
      </p>
    </div>
  );
}
