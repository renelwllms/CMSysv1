'use client';

import { useEffect, useRef, useState } from 'react';
import Script from 'next/script';

type Widget = {
  render: (target: HTMLElement, options: {
    sitekey: string;
    action: string;
    callback: (token: string) => void;
    'expired-callback': () => void;
    'error-callback': () => void;
  }) => string;
  remove: (id: string) => void;
};

const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;

export function Turnstile({ onToken, generation }: { onToken: (value: string) => void; generation: number }) {
  const target = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const turnstile = (window as Window & { turnstile?: Widget }).turnstile;
    if (!siteKey || !ready || !target.current || !turnstile) return;
    const id = turnstile.render(target.current, {
      sitekey: siteKey,
      action: 'contact_request',
      callback: token => { setFailed(false); onToken(token); },
      'expired-callback': () => onToken(''),
      'error-callback': () => { onToken(''); setFailed(true); },
    });
    return () => turnstile.remove(id);
  }, [ready, generation, onToken]);

  return (
    <>
      {siteKey && <Script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
        onReady={() => setReady(true)} onError={() => setFailed(true)} strategy="afterInteractive" />}
      <div ref={target} />
      {(!siteKey || failed) && <p role="status" className="text-sm">
        Verification is unavailable. Email <a className="underline" href="mailto:support@edgepoint.co.nz">support@edgepoint.co.nz</a>.
      </p>}
    </>
  );
}
