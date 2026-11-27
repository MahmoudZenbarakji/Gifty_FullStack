'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}
type BarcodeDetectorCtor = new (options: { formats: string[] }) => BarcodeDetectorLike;

/** Camera QR scan using the browser's BarcodeDetector. Hidden where unsupported; manual entry is always available. */
export function QrScanButton({ onDetected }: { onDetected: (value: string) => void }) {
  const t = useTranslations('deduct');
  const [supported, setSupported] = useState(false);
  const [active, setActive] = useState(false);
  const [failed, setFailed] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const handler = useRef(onDetected);
  handler.current = onDetected;

  useEffect(() => {
    setSupported(typeof window !== 'undefined' && 'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia);
  }, []);

  useEffect(() => {
    if (!active) return;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    let cancelled = false;
    const Detector = (window as unknown as { BarcodeDetector: BarcodeDetectorCtor }).BarcodeDetector;
    const detector = new Detector({ formats: ['qr_code'] });

    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: 'environment' } })
      .then(async (s) => {
        if (cancelled) {
          s.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = s;
        if (video.current) {
          video.current.srcObject = s;
          await video.current.play();
        }
        timer = setInterval(async () => {
          if (!video.current) return;
          const found = await detector.detect(video.current).catch(() => []);
          const value = found[0]?.rawValue;
          if (value) {
            setActive(false);
            handler.current(value);
          }
        }, 400);
      })
      .catch(() => {
        setFailed(true);
        setActive(false);
      });

    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [active]);

  if (!supported) return null;

  return (
    <>
      <button className="gifty-btn gifty-btn--secondary" type="button" onClick={() => { setFailed(false); setActive((v) => !v); }}>
        {active ? t('scanStop') : t('scan')}
      </button>
      {failed ? <p className="gifty-alert gifty-alert--error" role="alert">{t('scanFailed')}</p> : null}
      {active ? <video ref={video} muted playsInline style={{ width: '100%', maxWidth: 360, borderRadius: 12 }} /> : null}
    </>
  );
}
