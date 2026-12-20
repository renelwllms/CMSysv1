'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export function useCheckoutSound() {
  const audio = useRef<AudioContext | null>(null);
  const [listening, setListening] = useState(false);
  const play = useCallback(() => {
    const context = audio.current;
    if (context?.state !== 'running') return;
    const tone = context.createOscillator();
    const gain = context.createGain();
    tone.connect(gain).connect(context.destination);
    tone.frequency.value = 660;
    gain.gain.setValueAtTime(0.1, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.32);
    tone.start();
    tone.stop(context.currentTime + 0.35);
  }, []);
  const enable = useCallback(async () => {
    try {
      audio.current ??= new AudioContext();
      await audio.current.resume();
      setListening(true);
      play();
    } catch { setListening(false); }
  }, [play]);
  useEffect(() => () => { void audio.current?.close(); audio.current = null; }, []);
  return { listening, enable, play };
}
