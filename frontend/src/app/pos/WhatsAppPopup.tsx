'use client';

import { useEffect, useRef, useState } from 'react';
import { useSocket } from '@/contexts/SocketContext';

const soundKey = 'brewpoint-pos-whatsapp-sound';
const alertDelay = 120_000;
const repeatInterval = 15_000;
const sounds = {
  Chime: [659, 880],
  'Double beep': [880, 880],
  Bell: [523, 784, 1047],
  Silent: [],
};
type Sound = keyof typeof sounds;

function playSound(context: AudioContext, sound: Sound) {
  const output = context.createGain();
  output.connect(context.destination);
  sounds[sound].forEach((frequency, index) => {
    const start = context.currentTime + index * .23;
    const tone = context.createOscillator();
    const envelope = context.createGain();
    tone.type = 'sine';
    tone.frequency.value = frequency;
    envelope.gain.setValueAtTime(.001, start);
    envelope.gain.exponentialRampToValueAtTime(.22, start + .02);
    envelope.gain.exponentialRampToValueAtTime(.001, start + .19);
    tone.connect(envelope).connect(output);
    tone.start(start);
    tone.stop(start + .2);
  });
  return () => output.disconnect();
}

export function useWhatsAppAlert(userId?: string) {
  const { socket } = useSocket();
  const [pending, setPending] = useState<{ userId: string; since: number }>();
  const [sound, setSound] = useState<Sound>('Chime');
  const context = useRef<AudioContext | null>(null);
  const stopPlayback = useRef<(() => void) | undefined>(undefined);
  const since = pending && pending.userId === userId ? pending.since : undefined;

  function stopSound() {
    stopPlayback.current?.();
    stopPlayback.current = undefined;
  }

  async function enableAudio() {
    context.current ??= new AudioContext();
    const audio = context.current;
    if (audio.state !== 'running') await audio.resume();
    return audio;
  }

  useEffect(() => {
    try {
      const saved = localStorage.getItem(soundKey);
      if (saved && Object.hasOwn(sounds, saved)) setSound(saved as Sound);
    } catch {
      // The default sound still works when storage is unavailable.
    }
  }, []);

  useEffect(() => {
    if (!userId) return;
    const notify = () => {
      const now = Date.now();
      setPending(current => current?.userId === userId ? current : { userId, since: now });
    };
    socket?.on('whatsapp:incoming', notify);
    return () => { socket?.off('whatsapp:incoming', notify); };
  }, [socket, userId]);

  useEffect(() => {
    if (!userId || sound === 'Silent') return;
    const activate = () => {
      if (context.current?.state !== 'running') void enableAudio().catch(() => {});
    };
    window.addEventListener('click', activate, true);
    window.addEventListener('keydown', activate, true);
    return () => {
      window.removeEventListener('click', activate, true);
      window.removeEventListener('keydown', activate, true);
    };
  }, [sound, userId]);

  useEffect(() => () => {
    stopSound();
    const audio = context.current;
    context.current = null;
    if (audio) void audio.close().catch(() => {});
  }, [userId]);

  useEffect(() => {
    if (since === undefined || sound === 'Silent') return;

    let timer: number;
    const remind = () => {
      const audio = context.current;
      if (audio?.state === 'running') {
        stopSound();
        stopPlayback.current = playSound(audio, sound);
      }
      timer = window.setTimeout(remind, repeatInterval);
    };
    timer = window.setTimeout(remind, Math.max(0, since + alertDelay - Date.now()));
    return () => {
      window.clearTimeout(timer);
      stopSound();
    };
  }, [since, sound]);

  function changeSound(next: Sound) {
    stopSound();
    setSound(next);
    try { localStorage.setItem(soundKey, next); } catch {}
  }

  async function previewSound() {
    const audio = await enableAudio();
    if (context.current !== audio || sound === 'Silent') return;
    stopSound();
    stopPlayback.current = playSound(audio, sound);
  }

  function dismiss() {
    stopSound();
    setPending(undefined);
  }

  return { visible: since !== undefined, dismiss, sound, changeSound, previewSound };
}

export function WhatsAppSoundSettings({ sound, changeSound, previewSound }: ReturnType<typeof useWhatsAppAlert>) {
  const [previewError, setPreviewError] = useState(false);
  return (
    <fieldset className="my-4">
      <legend className="mb-2 text-sm font-semibold">WhatsApp alert sound</legend>
      <div className="flex flex-wrap gap-2">
        {(Object.keys(sounds) as Sound[]).map(option => (
          <button key={option} type="button" className="pos-button" aria-pressed={sound === option} onClick={() => {
            changeSound(option);
            setPreviewError(false);
          }}>
            {option}
          </button>
        ))}
        <button type="button" className="pos-button" disabled={sound === 'Silent'} onClick={() => {
          setPreviewError(false);
          void previewSound().catch(() => setPreviewError(true));
        }}>
          Preview sound
        </button>
      </div>
      {previewError && <p role="status" className="mt-2 text-sm">Sound is unavailable on this register.</p>}
    </fieldset>
  );
}

export function WhatsAppPopup({ visible, dismiss }: { visible: boolean; dismiss: () => void }) {
  return (
    <>
      <span role="status" className="sr-only">{visible ? 'New WhatsApp message' : ''}</span>
      {visible && (
        <aside className="pos-whatsapp-popup" aria-label="WhatsApp notification">
          <p>New WhatsApp message</p>
          <div className="pos-whatsapp-actions">
            <a className="pos-button pos-whatsapp-link" href="/dashboard/whatsapp" target="_blank"
              rel="noopener noreferrer" onClick={dismiss}>
              Open inbox <span className="sr-only">(opens in a new tab)</span>
            </a>
            <button type="button" className="pos-button pos-quiet" onClick={dismiss}
              aria-label="Dismiss WhatsApp notification">
              Dismiss
            </button>
          </div>
        </aside>
      )}
    </>
  );
}
