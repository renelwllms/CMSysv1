'use client';

import { useEffect, useState } from 'react';
import api from '@/lib/axios';
import templates from '../../../docs/qr-checkout/meta-utility-templates.json';
import { apiBase, paymentError } from '@/lib/checkout';

const switches = {
  enabled: 'Enable the QR checkout workflow', counterEnabled: 'Pay at Counter', qrisEnabled: 'QRIS',
  transferEnabled: 'Bank Transfer', proofUploadsEnabled: 'Allow payment proof uploads',
  cashierSound: 'Cashier sound alerts', kitchenSound: 'Kitchen sound alerts',
  readyMessagesEnabled: 'Send WhatsApp pickup alerts',
  orderMessagesEnabled: 'Send WhatsApp order confirmation', receiptMessagesEnabled: 'Send WhatsApp payment receipt',
} as const;
const textFields = {
  receiptBusinessName: 'Business name on receipt', trayId: 'Tray return · Bahasa Indonesia', trayEn: 'Tray return · English',
  counterId: 'Counter instructions · Bahasa Indonesia', counterEn: 'Counter instructions · English',
  qrisId: 'QRIS instructions · Bahasa Indonesia', qrisEn: 'QRIS instructions · English',
  transferId: 'Transfer instructions · Bahasa Indonesia', transferEn: 'Transfer instructions · English',
  templateCounterId: 'Counter template · Bahasa Indonesia', templateCounterEn: 'Counter template · English',
  templateQrisId: 'QRIS template · Bahasa Indonesia', templateQrisEn: 'QRIS template · English',
  templateTransferId: 'Transfer template · Bahasa Indonesia', templateTransferEn: 'Transfer template · English',
  templateReadyId: 'Pickup template · Bahasa Indonesia', templateReadyEn: 'Pickup template · English',
  templateReceiptId: 'Receipt template · Bahasa Indonesia', templateReceiptEn: 'Receipt template · English',
} as const;
const bankFields = { bankName: 'Bank name', bankAccountNumber: 'Bank account number', bankAccountHolder: 'Account holder' } as const;
type Config = Record<keyof typeof switches, boolean> & Record<keyof typeof textFields, string | null> & {
  expiryMinutes: number; reviewMinutes: number; receiptAccent: string; qrisAssetId?: string;
};
type Bank = Record<keyof typeof bankFields, string>;

function TemplateGuide() {
  const [feedback, setFeedback] = useState('');
  return <details className="min-w-0 rounded-lg border p-3">
    <summary className="cursor-pointer py-2 font-semibold">WhatsApp template setup and sample values</summary>
    <ol className="my-3 list-decimal space-y-2 pl-5 text-sm">
      <li>In WhatsApp Manager, select the café account and open Message templates. Create a Utility template for each name below in Indonesian and English (US).</li>
      <li>Use numbered variables. Copy the body exactly, then enter each sample value in order. Only the receipt needs an image header. Upload a sample receipt with fictional customer details.</li>
      <li>Submit each version for review. Match the approved names to the language fields below. Verify webhook delivery and test with a café phone before enabling automatic messages.</li>
      <li>After server approval, select the notification types you want and save. Customers must enter their number and opt in.</li>
    </ol>
    {templates.map(template => {
      const body = template.components.find(component => component.type === 'BODY');
      if (!body?.text) return null;
      const text = body.text;
      const key = template.name + ' · ' + template.language;
      return <details key={key} className="border-t py-1 [overflow-wrap:anywhere]">
        <summary className="cursor-pointer py-3 font-medium">{key}</summary>
        <p className="text-sm">{template.components.some(component => component.type === 'HEADER') ? 'Image header' : 'No header'}</p>
        <p className="my-3 select-all whitespace-pre-wrap text-sm">{text}</p>
        <button className="brew-button brew-button--secondary" type="button" onClick={async () => {
          try { await navigator.clipboard.writeText(text); setFeedback(key + ' copied'); }
          catch { setFeedback('Select and copy the message above.'); }
        }}>Copy message body</button>
        <p role="status" className="text-sm">{feedback.startsWith(key) || feedback.startsWith('Select') ? feedback : ''}</p>
        <p className="mt-3 font-semibold">Sample values</p>
        <ol className="list-decimal pl-6 text-sm">{body.example?.body_text?.[0].map((value, index) =>
          <li key={index}>{value}</li>)}</ol>
      </details>;
    })}
  </details>;
}

export function CheckoutSettings() {
  const [config, setConfig] = useState<Config>();
  const [bank, setBank] = useState<Bank>({ bankName: '', bankAccountHolder: '', bankAccountNumber: '' });
  const [bankChanged, setBankChanged] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void Promise.all([api.get<Config>('/checkout/admin/settings'), api.get<Bank>('/settings')])
      .then(([a, b]) => {
        setConfig(a.data);
        setBank({ bankName: b.data.bankName || '', bankAccountNumber: b.data.bankAccountNumber || '',
          bankAccountHolder: b.data.bankAccountHolder || '' });
      }, () => setFeedback('Could not load QR payment settings.'));
  }, []);

  if (!config) return <p role="status">{feedback || 'Loading QR payment settings…'}</p>;

  async function upload(file: File) {
    setBusy(true); setFeedback('');
    try {
      const form = new FormData(); form.append('image', file);
      const { data } = await api.post<{ id: string }>('/checkout/admin/assets/qris', form, { headers: { 'Content-Type': undefined } });
      setConfig(previous => previous && ({ ...previous, qrisAssetId: data.id }));
      setFeedback('Image saved.');
    } catch { setFeedback('Could not save the image. Choose a PNG, JPEG, or WebP up to 5 MB.'); }
    finally { setBusy(false); }
  }

  return <form className="brew-panel space-y-5 p-5" onSubmit={async event => {
    event.preventDefault(); setBusy(true); setFeedback('');
    try {
      const { data } = await api.patch<Config>('/checkout/admin/settings', {
        ...Object.fromEntries(Object.keys(switches).map(key => [key, config[key as keyof typeof switches]])),
        ...Object.fromEntries(Object.keys(textFields).flatMap(key => config[key as keyof typeof textFields] == null ? []
          : [[key, config[key as keyof typeof textFields]]])),
        expiryMinutes: config.expiryMinutes, reviewMinutes: config.reviewMinutes, receiptAccent: config.receiptAccent,
      });
      setConfig(data);
      setFeedback('QR checkout settings saved.');
    } catch (error) { setFeedback(paymentError(error, 'Could not save QR checkout settings.')); }
    finally { setBusy(false); }
  }}>
    <h2 className="text-lg font-bold">QR Checkout and Receipts</h2>
    <TemplateGuide />
    <fieldset disabled={busy} className="grid gap-2 sm:grid-cols-2">
      <legend className="font-semibold">Checkout, proof and notifications</legend>
      {(Object.keys(switches) as (keyof typeof switches)[]).map(key => <label key={key} className="flex min-h-11 items-center gap-3">
        <input type="checkbox" checked={config[key]} onChange={event => setConfig({ ...config, [key]: event.target.checked })} />{switches[key]}
      </label>)}
      {(['expiryMinutes', 'reviewMinutes'] as const).map(key => <label key={key} className="grid gap-1">
        {key === 'expiryMinutes' ? 'Payment expiry (minutes)' : 'Proof review timeout (minutes)'}
        <input className="min-h-11 rounded border px-2" type="number" min="5" max="1440" required value={config[key] || ''}
          onChange={event => setConfig({ ...config, [key]: Number(event.target.value) })} />
      </label>)}
    </fieldset>
    <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
      <legend className="font-semibold">Merchant assets</legend>
      <label className="grid gap-2">Official merchant QRIS image
        {config.qrisAssetId && <img src={apiBase + '/checkout/asset/' + config.qrisAssetId} className="max-h-40 max-w-full object-contain object-left" alt="" />}
        <input type="file" accept="image/png,image/webp,image/jpeg" className="min-h-11 max-w-full" onChange={event => {
          const file = event.currentTarget.files?.[0]; event.currentTarget.value = '';
          if (file) void upload(file);
        }} />
      </label>
      <p className="text-sm">Receipts use the logo from Branding.</p>
      <label className="grid gap-1">Receipt accent colour
        <input className="min-h-11" type="color" value={config.receiptAccent}
          onChange={event => setConfig({ ...config, receiptAccent: event.target.value })} />
      </label>
    </fieldset>
    <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
      <legend className="font-semibold">Bank details used for cake and QR payments</legend>
      {(Object.keys(bankFields) as (keyof Bank)[]).map(key => <label className="grid gap-1" key={key}>{bankFields[key]}
        <input className="min-h-11 rounded border px-2" value={bank[key]} maxLength={120}
          onChange={event => { setBank({ ...bank, [key]: event.target.value }); setBankChanged(true); }} />
      </label>)}
      <button type="button" className="brew-button brew-button--secondary self-end justify-self-start" disabled={!bankChanged}
        onClick={async () => {
          setBusy(true);
          try { await api.put('/settings', bank); setBankChanged(false); setFeedback('Bank details saved.'); }
          catch { setFeedback('Could not save bank details.'); }
          finally { setBusy(false); }
        }}>Save bank details</button>
    </fieldset>
    <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
      <legend className="font-semibold">Payment instructions and receipt wording</legend>
      {(Object.keys(textFields) as (keyof typeof textFields)[]).map(key => <label className="grid gap-1" key={key}>{textFields[key]}
        <input className="min-h-11 rounded border px-2" value={config[key] ?? ''}
          maxLength={key.startsWith('template') ? 100 : key.startsWith('tray') ? 240 : key === 'receiptBusinessName' ? 120 : 200}
          onChange={event => setConfig({ ...config, [key]: event.target.value })} />
      </label>)}
    </fieldset>
    <button className="brew-button" disabled={busy}>Save QR checkout settings</button>
    {feedback && <p role="status">{feedback}</p>}
  </form>;
}
