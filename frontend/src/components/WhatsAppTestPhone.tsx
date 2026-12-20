'use client';

import { useState } from 'react';

const digits = (value: string) => value.replace(/[^\d+]/g, '');
const valid = (value: unknown): value is string =>
  typeof value === 'string' && /^\+?[\d ().-]+$/.test(value) && /^\+?\d{7,15}$/.test(digits(value));

export function WhatsAppTestPhone({ adminId, businessNumbers, value, onChange, disabled }: {
  adminId: string;
  businessNumbers: (string | undefined)[];
  value: string;
  onChange: (number: string) => void;
  disabled: boolean;
}) {
  const key = 'brewpoint:whatsapp-test-numbers:' + adminId;
  const [saved, setSaved] = useState<string[]>(() => {
    try {
      const list = JSON.parse(localStorage.getItem(key) || '[]');
      return Array.isArray(list) ? list.filter(valid) : [];
    } catch {
      return [];
    }
  });
  const [feedback, setFeedback] = useState('');
  const number = value.trim();
  const contacts = businessNumbers.filter(valid).filter((phone, index, all) =>
    phone !== '+1234567890' && all.findIndex(other => digits(other) === digits(phone)) === index &&
    !saved.some(other => digits(other) === digits(phone)));
  const known = [...contacts, ...saved].some(phone => digits(phone) === digits(number));

  function update(numbers: string[], message: string) {
    try {
      localStorage.setItem(key, JSON.stringify(numbers));
      setSaved(numbers);
      setFeedback(message);
    } catch {
      setFeedback('This browser blocked saving changes. You can still enter a number.');
    }
  }

  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-2">
      <legend className="text-sm font-medium text-gray-700">
        <label htmlFor="whatsapp-test-phone">Test Phone Number</label>
      </legend>
      {[...contacts, ...saved].map(phone => (
        <div key={phone} className="flex flex-wrap items-center gap-1 text-sm">
          <button type="button" className="brew-rail-link min-h-11 break-all border border-gray-300 tabular-nums aria-pressed:bg-brand-soft"
            aria-pressed={digits(phone) === digits(value)}
            onClick={() => { onChange(phone); setFeedback(''); }}>
            {phone}
          </button>
          {saved.includes(phone)
            ? <button type="button" className="brew-rail-link min-h-11" aria-label={'Remove ' + phone}
                onClick={() => update(saved.filter(item => item !== phone), 'Number removed from this browser.')}>Remove</button>
            : <span className="text-gray-600">Business contact</span>}
        </div>
      ))}
      <input id="whatsapp-test-phone" name="whatsapp-test-phone" type="tel" autoComplete="section-watest tel"
        value={value} onChange={event => { onChange(event.target.value); setFeedback(''); }}
        className="min-h-11 w-full rounded-lg border border-gray-300 px-4 py-2 focus:ring-2 focus:ring-brand disabled:bg-gray-100 disabled:cursor-not-allowed"
        placeholder="+64 21 123 4567" />
      <button type="button" className="brew-rail-link min-h-11 text-sm disabled:opacity-60"
        disabled={!valid(number) || known}
        onClick={() => update([...saved, number], 'Number saved in this browser.')}>
        Save number in this browser
      </button>
      {feedback && <p role="status" className="text-sm">{feedback}</p>}
    </fieldset>
  );
}
