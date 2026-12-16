import { useEffect } from 'react';

type InputMode = 'touch' | 'fine';

export interface InputModeEnvironment {
  innerWidth?: number;
  maxTouchPoints?: number;
  userAgent?: string;
  platform?: string;
}

export function detectInitialDocumentInputMode(env: InputModeEnvironment): InputMode {
  const width = env.innerWidth ?? (typeof window !== 'undefined' ? window.innerWidth : 1024);
  const maxTouchPoints = env.maxTouchPoints ?? (typeof navigator !== 'undefined' ? navigator.maxTouchPoints : 0);
  const userAgent = env.userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  const platform = env.platform ?? (typeof navigator !== 'undefined' ? navigator.platform : '');
  if (width <= 768) return 'touch';
  const touchFirstDevice = maxTouchPoints > 0 && (/Android|iPhone|iPad|iPod|Mobile|Tablet/i.test(userAgent)
    || (platform === 'MacIntel' && maxTouchPoints > 1));
  return touchFirstDevice ? 'touch' : 'fine';
}

let mountedCount = 0;
let cleanupListeners: (() => void) | null = null;
let lastTouchAt = 0;

function setDocumentInputMode(mode: InputMode) {
  if (typeof document !== 'undefined') document.documentElement.dataset.inputMode = mode;
}

export function useDocumentInputMode() {
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return undefined;
    mountedCount += 1;
    if (mountedCount === 1) {
      setDocumentInputMode(detectInitialDocumentInputMode({
        innerWidth: window.innerWidth,
        maxTouchPoints: navigator.maxTouchPoints,
        userAgent: navigator.userAgent,
        platform: navigator.platform,
      }));
      const onPointerDown = (event: PointerEvent) => {
        if (event.pointerType === 'touch') {
          lastTouchAt = Date.now();
          setDocumentInputMode('touch');
        } else if (event.pointerType === 'pen' || (event.pointerType === 'mouse' && Date.now() - lastTouchAt > 800)) {
          setDocumentInputMode('fine');
        }
      };
      const onPointerMove = (event: PointerEvent) => {
        if ((event.pointerType === 'mouse' || event.pointerType === 'pen') && Date.now() - lastTouchAt > 800) {
          setDocumentInputMode('fine');
        }
      };
      window.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true });
      window.addEventListener('pointermove', onPointerMove, { capture: true, passive: true });
      cleanupListeners = () => {
        window.removeEventListener('pointerdown', onPointerDown, true);
        window.removeEventListener('pointermove', onPointerMove, true);
        cleanupListeners = null;
        lastTouchAt = 0;
      };
    }
    return () => {
      mountedCount -= 1;
      if (mountedCount === 0) cleanupListeners?.();
    };
  }, []);
}
