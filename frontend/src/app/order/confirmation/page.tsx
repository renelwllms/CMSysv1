'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import api from '@/lib/axios';
import { apiBase, brandAsset, countdown, methods, paymentChat, type Method } from '@/lib/checkout';
import { formatCurrency } from '@/lib/currency';

type Tracking = {
  orderNumber: string; tableNumber: string; tableId: string; status: string; language: string;
  expiresAt: string; serverTime: string; paymentStatus: string; underReview: boolean; proofRejection?: string;
  total: string; subtotal: string; tax: string; service: string; method: Method; methods?: Method[]; notes?: string;
  businessWhatsApp?: string;
  instruction: { id: string; en: string }; proofEnabled: boolean; qrisAssetId?: string;
  bank?: { name: string; number: string; holder: string }; businessName?: string; logoUrl?: string;
  items: { id: string; name: string; nameId?: string; modifiers: { label: string }[]; quantity: number; size?: string;
    notes?: string; unitPrice: string; subtotal: string }[];
};

export default function ConfirmationPage() {
  const [access, setAccess] = useState<{ id: string; authorization: string } | null>(null);
  const [order, setOrder] = useState<Tracking | null>(null);
  const [language, setLanguage] = useState<'id' | 'en'>('id');
  const [loadError, setLoadError] = useState(false);
  const [feedback, setFeedback] = useState<'uploaded' | 'uploadError' | 'copied' | 'copyError'>();
  const [offset, setOffset] = useState(0);
  const [now, setNow] = useState(Date.now);
  const [imageFailed, setImageFailed] = useState(false);
  const [uploading, setUploading] = useState(false);

  const refresh = useCallback(async (auth: NonNullable<typeof access>, signal?: AbortSignal) => {
    const { data } = await api.get<Tracking>('/checkout/orders/' + auth.id, {
      headers: { Authorization: auth.authorization }, signal, timeout: 7000,
    });
    if (signal?.aborted) return;
    setOrder(data);
    setOffset(Date.parse(data.serverTime) - Date.now());
    setNow(Date.now());
    setLoadError(false);
    return data;
  }, []);

  useEffect(() => {
    const [id, token] = location.hash.slice(1).split('.');
    if (!id || !token) { setLoadError(true); return; }
    setAccess({ id, authorization: 'Bearer ' + token });
  }, []);

  useEffect(() => {
    if (!access) return;
    const controller = new AbortController();
    let first = true;
    const load = () => void refresh(access, controller.signal).then(result => {
      if (first && result) {
        const choice = sessionStorage.getItem('brewpoint-guest-language');
        setLanguage(choice === 'en' || (!choice && result.language === 'ENGLISH') ? 'en' : 'id');
        first = false;
      }
    }, () => { if (!controller.signal.aborted) setLoadError(true); });
    load();
    const timer = setInterval(load, 4000);
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => { controller.abort(); clearInterval(timer); clearInterval(clock); };
  }, [access, refresh]);

  const copy = (id: string, en: string) => language === 'id' ? id : en;
  const money = (value: string) => formatCurrency(Number(value), 'IDR');
  const copyValue = (value: string) => void navigator.clipboard.writeText(value)
    .then(() => setFeedback('copied'), () => setFeedback('copyError'));

  if (!order) return <main className="brew-guest grid min-h-screen place-items-center p-6">
    <section className="brew-panel max-w-md space-y-3 p-6">
      <p role="status">{loadError ? copy('Tautan pesanan tidak tersedia.', 'Order link unavailable.') : copy('Memuat pesanan…', 'Loading your order…')}</p>
      <Link className="brew-rail-link" href="/order">{copy('Kembali ke Menu', 'Return to Menu')}</Link>
    </section>
  </main>;
  const seconds = Math.ceil((Date.parse(order.expiresAt) - now - offset) / 1000);
  const time = countdown(seconds);
  const waiting = order.status === 'AWAITING_PAYMENT';
  const chat = paymentChat(order.businessWhatsApp, order.orderNumber, language);
  const canPay = waiting && !order.underReview && seconds > 0;
  const status = {
    AWAITING_PAYMENT: order.underReview ? copy('Bukti pembayaran sedang diperiksa', 'Payment proof under review')
      : order.proofRejection ? copy('Bukti pembayaran ditolak', 'Payment proof rejected')
      : copy('Menunggu pembayaran', 'Awaiting payment'),
    PAID: copy('Lunas · Dalam antrean', 'Paid · Queued'),
    COOKING: copy('Sedang disiapkan', 'Preparing'),
    READY: copy('Siap diambil', 'Ready to collect'),
    COMPLETED: copy('Selesai', 'Completed'),
    CANCELLED: copy('Dibatalkan', 'Cancelled'),
    EXPIRED: copy('Kedaluwarsa', 'Expired'),
  }[order.status] ?? order.status;
  const qris = apiBase + '/checkout/asset/' + order.qrisAssetId;

  return <main className="brew-guest min-h-screen px-4 py-8" lang={language}>
    <div className="mx-auto grid max-w-2xl grid-cols-[minmax(0,1fr)] gap-5">
      <section className="brew-panel min-w-0 space-y-3 p-5 sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {order.logoUrl && <img src={brandAsset(order.logoUrl)} alt="" className="max-h-14 max-w-40 object-contain" />}
          <span className="font-semibold">{order.businessName || 'BrewPoint'}</span>
          <button type="button" className="brew-rail-link min-h-11" lang={language === 'id' ? 'en' : 'id'} onClick={() => {
            const next = language === 'id' ? 'en' : 'id';
            setLanguage(next);
            sessionStorage.setItem('brewpoint-guest-language', next);
          }}>
            {language === 'id' ? 'English' : 'Bahasa Indonesia'}
          </button>
        </div>
        <p>{copy('Nomor Pesanan', 'Order Number')}</p>
        <h1 className="brew-heading break-words">{order.orderNumber}</h1>
        <p>{copy('Meja', 'Table')} {order.tableNumber}</p>
        <p role="status" className="font-bold">{status}</p>
        {waiting && order.underReview && <p>{copy('Kasir akan memeriksa dana yang diterima.', 'The cashier will verify the funds received.')}</p>}
        {waiting && !order.underReview && <p className={`font-semibold tabular-nums ${time.color}`}>
          {copy('Sisa waktu pembayaran', 'Time left to pay')} · {time.text}
        </p>}
        {loadError && <p role="status">{copy('Pembaruan terputus. Mencoba kembali…', 'Updates interrupted. Reconnecting…')}</p>}
      </section>

      <section className="brew-panel min-w-0 space-y-3 p-5 sm:p-7">
        <h2 className="text-lg font-bold">{methods[order.method][language]}</h2>
        <p className="text-2xl font-bold tabular-nums">{money(order.total)}</p>
        {canPay && order.method !== 'QRIS' && <p className="font-semibold">{order.instruction[language]}</p>}
        {canPay && order.method === 'QRIS' && <>
          <ol className="list-decimal space-y-2 pl-5">
            <li>{copy('Pindai kode QRIS di bawah ini dengan aplikasi bank atau dompet digital. Jika menggunakan satu ponsel, unduh kode lalu pilih dari galeri di aplikasi pembayaran.',
              'Scan the QRIS code below with your banking or wallet app. On one phone, download the code and select it from your photo library in the payment app.')}</li>
            <li>{copy('Periksa nama penerima dan bayar tepat', 'Check the merchant name and pay exactly')} <strong>{money(order.total)}</strong>.</li>
            <li>{order.proofEnabled ? copy('Unggah bukti pembayaran di halaman ini, lalu tunggu konfirmasi kasir.',
              'Upload proof on this page and wait for the cashier to confirm payment.')
              : copy('Tunjukkan bukti pembayaran kepada kasir.', 'Show your payment proof to the cashier.')}</li>
          </ol>
          {order.instruction[language] && ![
            'Pindai QRIS resmi, bayar sesuai nominal, lalu unggah bukti pembayaran.',
            'Scan the official merchant QRIS, pay the exact amount, then upload your proof.',
          ].includes(order.instruction[language]) && <p>{order.instruction[language]}</p>}
          {!order.qrisAssetId && <p role="alert">{copy('Kode QRIS tidak tersedia. Hubungi kasir.', 'QRIS code unavailable. Please ask the cashier.')}</p>}
        </>}
        {waiting && order.proofRejection && <p role="alert">{order.proofRejection}</p>}
        {canPay && order.qrisAssetId && <>
          {imageFailed && <p role="alert">{copy('Kode tidak dapat dimuat. Unduh QRIS atau hubungi kasir.', 'The code could not load. Download the QRIS image or ask the cashier.')}</p>}
          <img onError={() => setImageFailed(true)} src={qris} alt={copy('QRIS resmi merchant', 'Official merchant QRIS')} className="mx-auto max-h-96 max-w-full bg-white object-contain" />
          <a className="brew-button" href={qris + '?download=1'}>{copy('Unduh QRIS', 'Download QRIS')}</a>
        </>}
        {canPay && order.bank && <dl className="space-y-2">
          <div><dt>{copy('Bank dan Pemilik Rekening', 'Bank and Account Holder')}</dt><dd className="font-bold">{order.bank.name} · {order.bank.holder}</dd></div>
          {[[copy('Nomor Rekening', 'Account Number'), order.bank.number, order.bank.number],
            [copy('Jumlah Transfer', 'Transfer Amount'), money(order.total), order.total],
            [copy('Referensi Pembayaran', 'Payment Reference'), order.orderNumber, order.orderNumber]].map(([label, value, raw]) =>
            <div key={label} className="flex flex-wrap items-center justify-between gap-2 border-b pb-1">
              <div><dt>{label}</dt><dd className="font-bold">{value}</dd></div>
              <button type="button" className="brew-rail-link min-h-11" aria-label={copy('Salin ', 'Copy ') + label} onClick={() => copyValue(raw)}>
                {copy('Salin', 'Copy')}
              </button>
            </div>)}
        </dl>}
        {access && waiting && order.proofEnabled && (seconds > 0 || order.underReview) &&
          <label className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 pt-2 font-semibold">
            {copy('Unggah bukti pembayaran (gambar atau PDF, maks. 5 MB)', 'Upload payment proof (image or PDF, max. 5 MB)')}
            <input type="file" accept="image/png,image/jpeg,image/webp,application/pdf" className="min-h-11 w-full min-w-0 max-w-full" disabled={uploading}
              onChange={async event => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                if (!file) return;
                setUploading(true);
                setFeedback(undefined);
                try {
                  const form = new FormData(); form.append('proof', file);
                  await api.post('/checkout/orders/' + access.id + '/proofs', form, {
                    headers: { Authorization: access.authorization, 'Content-Type': undefined },
                  });
                  setFeedback('uploaded');
                  await refresh(access);
                } catch { setFeedback('uploadError'); }
                finally { setUploading(false); }
              }} />
          </label>}
        {feedback && <p role="status">{({
          uploaded: copy('Bukti diterima.', 'Proof received.'),
          uploadError: copy('Bukti tidak berhasil diunggah. Periksa ukuran, jenis file, dan status pesanan.', 'Upload failed. Check the file size, format, and order status.'),
          copied: copy('Disalin.', 'Copied.'), copyError: copy('Salin nilai secara manual.', 'Copy the value manually.'),
        })[feedback]}</p>}
        {waiting && order.methods && order.methods.length > 1 && <p className="text-sm">
          {copy('Untuk mengganti metode pembayaran, hubungi kasir. Pilihan', 'Ask the cashier to change your payment method. Available options')} · {order.methods.map(key => methods[key][language]).join(' · ')}
        </p>}
        {canPay && order.method !== 'CASH' && chat && <a className="flex min-h-11 items-center font-semibold underline" href={chat} target="_blank" rel="noreferrer">
          {copy('Butuh bantuan? Hubungi kasir lewat WhatsApp', 'Need help? Ask the cashier on WhatsApp')}
        </a>}
      </section>

      <section className="brew-panel min-w-0 space-y-3 p-5 sm:p-7">
        <h2 className="text-lg font-bold">{copy('Ringkasan Pesanan', 'Order Summary')}</h2>
        <ul className="divide-y">
          {order.items.map(item => <li key={item.id} className="flex justify-between gap-3 py-3">
            <div className="min-w-0 break-words"><strong>{item.quantity} × {(language === 'id' && item.nameId) || item.name}</strong>
              <p>{[item.size, ...item.modifiers.map(option => option.label)].filter(Boolean).join(' · ')}</p>
              {item.notes && <p>{item.notes}</p>}
            </div>
            <span className="shrink-0">{money(item.subtotal)}</span>
          </li>)}
        </ul>
        {order.notes && <p>{order.notes}</p>}
        <p>{copy('Subtotal', 'Subtotal')} {money(order.subtotal)} · {copy('Pajak', 'Tax')} {money(order.tax)} · {copy('Layanan', 'Service')} {money(order.service)}</p>
      </section>
      <Link className="brew-button justify-self-start" href={'/order?table=' + encodeURIComponent(order.tableId)}>
        {copy('Buat Pesanan Baru', 'Place Another Order')}
      </Link>
    </div>
  </main>;
}
