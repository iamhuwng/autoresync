import React, { useState } from 'react';
import type { ListeningV2ContrastMode, ListeningV2TextSize } from './listeningV2Runtime.types';

export interface ListeningV2SoundCheckProps {
  readonly title: string;
  readonly contrast: ListeningV2ContrastMode;
  readonly textSize: ListeningV2TextSize;
  readonly volume: number;
  readonly onVolumeChange: (nextVolume: number) => void;
  readonly onContinue: () => void;
  readonly antiSelectClass?: string;
  readonly exitButton?: React.ReactNode;
  readonly children?: React.ReactNode;
}

export const ListeningV2SoundCheck: React.FC<ListeningV2SoundCheckProps> = ({
  title,
  contrast,
  textSize,
  volume,
  onVolumeChange,
  onContinue,
  antiSelectClass,
  exitButton,
  children,
}) => {
  const [tested, setTested] = useState(false);

  const handleTestSound = () => {
    setTested(true);
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 440;
      gain.gain.value = Math.max(0.05, volume * 0.2);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.onended = () => {
        void ctx.close?.();
      };
      osc.start();
      osc.stop(ctx.currentTime + 0.35);
    } catch {
      // jsdom or restricted browser audio context
    }
  };

  return (
    <div
      className={`lisv2-runtime ${antiSelectClass ?? ''}`.trim()}
      data-contrast={contrast}
      data-text-size={textSize}
      data-testid="lisv2-sound-check"
    >
      <div className="lisv2-sound-check">
        <div className="lisv2-sound-card">
          <h1 style={{ marginTop: 0 }}>Sound Check</h1>
          <p>{title}</p>
          <p style={{ color: 'var(--lisv2-muted)' }}>
            Put on your headphones and click <strong>Test sound</strong> to verify you can hear the
            audio clearly before starting.
          </p>
          <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', margin: '1rem 0' }}>
            <button type="button" className="lisv2-btn" onClick={handleTestSound}>
              Test sound
            </button>
            <label className="lisv2-volume-control">
              <span>Volume</span>
              <input
                type="range"
                aria-label="Sound check volume"
                min={0}
                max={1}
                step={0.05}
                value={volume}
                onChange={(e) => onVolumeChange(Number(e.target.value))}
              />
            </label>
          </div>
          {tested && (
            <p role="status" style={{ fontSize: '0.875rem', color: 'var(--lisv2-accent)' }}>
              Test sound played. Adjust volume if needed, then continue.
            </p>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '1.25rem' }}>
            {exitButton}
            <button
              type="button"
              className="lisv2-btn lisv2-btn-primary"
              onClick={onContinue}
            >
              Continue to Test
            </button>
          </div>
        </div>
      </div>
      {children}
    </div>
  );
};
