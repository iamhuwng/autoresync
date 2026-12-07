import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ListeningV2AudioBar } from './ListeningV2AudioBar';
import { ListeningV2DeliveryClientError } from '../../../services/listening-v2/listeningV2DeliveryClient';
import type { ListeningV2StudentPart } from '../../../services/listening-v2/listeningV2Projection.service';

const SAMPLE_PARTS: readonly ListeningV2StudentPart[] = [
  {
    partId: 'part-1',
    partNumber: 1,
    title: 'Part 1',
    taskGroupIds: ['g1'],
    audio: {
      assetId: 'asset-b2-1',
      durationSeconds: 300,
    },
  },
];

const PRACTICE_POLICY = {
  allowReplay: true,
  allowSpeedControl: true,
  allowSkipSection: false,
  allowPauseAudio: true,
};

const audioProps = {
  parts: SAMPLE_PARTS,
  playingPartNumber: 1,
  audioPolicy: PRACTICE_POLICY,
  volume: 0.4,
  onVolumeChange: () => {},
  onPlayingPartChange: () => {},
  onAllPartsCompleted: () => {},
  resolvePartAudioUrl: () => 'https://audio.example.com/part-1',
  isActive: true,
} satisfies React.ComponentProps<typeof ListeningV2AudioBar>;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('ListeningV2AudioBar playback policies', () => {
  it('keeps pause-only controls from bypassing the lead-in countdown', async () => {
    vi.useFakeTimers();
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
    const parts = SAMPLE_PARTS.map((part) => ({
      ...part,
      audio: { ...part.audio!, waitTimeBefore: 2 },
    }));
    render(<ListeningV2AudioBar {...audioProps} parts={parts}
      audioPolicy={{ ...PRACTICE_POLICY, allowReplay: false }}
    />);
    await act(async () => {});
    const playButton = screen.getByRole('button', { name: 'Play audio' });
    expect(playButton).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Skip countdown' })).not.toBeInTheDocument();
    fireEvent.keyDown(playButton, { key: 'k' });
    await act(async () => { vi.advanceTimersByTime(1_000); });
    expect(screen.getByTestId('lisv2-audio-bar')).toHaveTextContent('starts in 1s');
    expect(play).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(1_000); });
    expect(play).toHaveBeenCalledTimes(1);
  });

  it('clamps seeking, applies 2x speed, restores volume and enforces the final replay limit', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
    const parts = SAMPLE_PARTS.map((part) => ({
      ...part,
      audio: { ...part.audio!, playLimit: 2 },
    }));
    const onComplete = vi.fn();
    const onVolumeChange = vi.fn();
    let secondaryState: import('./ListeningV2AudioBar').ListeningV2SecondaryAudioState | null = null;
    const props = {
      ...audioProps,
      parts,
      onAllPartsCompleted: onComplete,
      onVolumeChange,
      onSecondaryControlsChange: (state: import('./ListeningV2AudioBar').ListeningV2SecondaryAudioState) => {
        secondaryState = state;
      },
    };
    const { container, rerender } = render(<ListeningV2AudioBar {...props} />);
    await screen.findByRole('button', { name: 'Pause audio' });

    // Main audio bar is decluttered: secondary controls are not rendered inline
    expect(screen.queryByRole('button', { name: 'Rewind 5 seconds' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Forward 5 seconds' })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Audio playback speed' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Replay audio' })).not.toBeInTheDocument();

    const audio = container.querySelector('audio')!;
    Object.defineProperty(audio, 'duration', { value: 300, configurable: true });
    fireEvent.loadedMetadata(audio);
    audio.currentTime = 2;
    act(() => {
      secondaryState!.onSkipBy(-5);
    });
    expect(audio.currentTime).toBe(0);
    audio.currentTime = 298;
    fireEvent.keyDown(screen.getByRole('button', { name: 'Pause audio' }), { key: 'l' });
    expect(audio.currentTime).toBe(300);
    act(() => {
      secondaryState!.onPlaybackRateChange(2);
    });
    expect(audio.playbackRate).toBe(2);

    const volumeSlider = screen.getByRole('slider', { name: 'Audio volume' });
    fireEvent.keyDown(volumeSlider, { key: 'm' });
    expect(onVolumeChange).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Mute audio' }), { key: 'm' });
    expect(onVolumeChange).toHaveBeenLastCalledWith(0);
    rerender(<ListeningV2AudioBar {...props} volume={0} />);
    expect(audio.muted).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Unmute audio' }));
    expect(onVolumeChange).toHaveBeenLastCalledWith(0.4);

    fireEvent.ended(audio);
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(secondaryState!.replaysRemaining).toBe(1);
    play.mockClear();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Unmute audio' }), { key: 'k' });
    expect(play).not.toHaveBeenCalled();
    act(() => {
      secondaryState!.onReplay();
    });
    await screen.findByRole('button', { name: 'Pause audio' });
    expect(audio.currentTime).toBe(0);
    expect(play).toHaveBeenCalledTimes(1);
    fireEvent.ended(audio);
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(secondaryState!.replayLimitReached).toBe(true);
    expect(secondaryState!.replaysRemaining).toBe(0);
  });

  it('keeps strict playback failures retryable without offering a way to skip the part', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play')
      .mockRejectedValueOnce(new DOMException('Interrupted source', 'AbortError'))
      .mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
    const resolvePartAudioUrl = vi.fn().mockResolvedValueOnce('https://audio.example.com/part-1')
      .mockResolvedValueOnce('')
      .mockResolvedValue('https://audio.example.com/part-1');
    const { container } = render(<ListeningV2AudioBar {...audioProps}
      audioPolicy={{ allowReplay: false, allowPauseAudio: false, allowSkipSection: false, allowSpeedControl: false }}
      resolvePartAudioUrl={resolvePartAudioUrl}
    />);
    await waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('button', { name: 'Start audio' })).not.toBeInTheDocument();
    const audio = container.querySelector('audio')!;
    const mute = screen.getByRole('button', { name: 'Mute audio' });
    audio.currentTime = 10;
    for (const key of ['j', 'k', 'l']) fireEvent.keyDown(mute, { key });
    expect(audio.currentTime).toBe(10);
    expect(play).toHaveBeenCalledTimes(1);
    fireEvent.error(audio);
    await screen.findByRole('button', { name: 'Retry audio' });
    expect(screen.queryByRole('button', { name: 'Continue' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Skip audio part' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry audio' }));
    await waitFor(() => expect(play).toHaveBeenCalledTimes(2));
  });
});

describe('ListeningV2AudioBar B2 signed URL expiry recovery', () => {
  it('proactively refreshes signed URLs before refreshAfter while preserving playback position', async () => {
    vi.useFakeTimers();
    const now = Date.now();
    const resolver = vi.fn()
      .mockResolvedValueOnce({
        url: 'https://audio.example.com/signed-v1',
        expiresAt: now + 120_000,
        refreshAfter: now + 5_000,
      })
      .mockResolvedValueOnce({
        url: 'https://audio.example.com/signed-v2',
        expiresAt: now + 240_000,
        refreshAfter: now + 180_000,
      });

    const { container } = render(
      <ListeningV2AudioBar
        parts={SAMPLE_PARTS}
        playingPartNumber={1}
        audioPolicy={PRACTICE_POLICY}
        volume={1}
        onVolumeChange={() => {}}
        onPlayingPartChange={() => {}}
        onAllPartsCompleted={() => {}}
        resolvePartAudioUrl={resolver}
        isActive
      />,
    );

    await act(async () => {
      await Promise.resolve();
    });

    const audio = container.querySelector('audio') as HTMLAudioElement;
    expect(audio.getAttribute('src')).toBe('https://audio.example.com/signed-v1');

    Object.defineProperty(audio, 'duration', { value: 300, configurable: true });
    audio.currentTime = 42;
    fireEvent.timeUpdate(audio);

    await act(async () => {
      vi.advanceTimersByTime(5_100);
      await Promise.resolve();
    });

    expect(resolver).toHaveBeenCalledTimes(2);
    expect(audio.getAttribute('src')).toBe('https://audio.example.com/signed-v2');

    fireEvent.loadedMetadata(audio);
    expect(audio.currentTime).toBe(42);
  });

  it('recovers from <audio> error with bounded retries and never enters an infinite loop', async () => {
    const resolver = vi.fn()
      .mockResolvedValueOnce({ url: 'https://audio.example.com/expired-1' })
      .mockResolvedValueOnce({ url: 'https://audio.example.com/refreshed-2' })
      .mockResolvedValueOnce({ url: 'https://audio.example.com/refreshed-3' });

    const { container } = render(
      <ListeningV2AudioBar
        parts={SAMPLE_PARTS}
        playingPartNumber={1}
        audioPolicy={PRACTICE_POLICY}
        volume={1}
        onVolumeChange={() => {}}
        onPlayingPartChange={() => {}}
        onAllPartsCompleted={() => {}}
        resolvePartAudioUrl={resolver}
        isActive
      />,
    );

    await waitFor(() => {
      expect(container.querySelector('audio')?.getAttribute('src')).toBe('https://audio.example.com/expired-1');
    });

    const audio = container.querySelector('audio') as HTMLAudioElement;
    fireEvent.error(audio);
    await waitFor(() => {
      expect(audio.getAttribute('src')).toBe('https://audio.example.com/refreshed-2');
    });

    fireEvent.error(audio);
    await waitFor(() => {
      expect(audio.getAttribute('src')).toBe('https://audio.example.com/refreshed-3');
    });

    // Third consecutive error exceeds MAX_ERROR_REFRESHES (2) -> stops retrying & shows Retry audio
    fireEvent.error(audio);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Retry audio' })).toBeInTheDocument();
    });
    expect(resolver).toHaveBeenCalledTimes(3);
  });

  it('uses an in-flight proactive refresh to recover from a concurrent media error', async () => {
    vi.useFakeTimers();
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    let resolveRefresh!: (value: string) => void;
    const refreshResult = new Promise<string>((resolve) => { resolveRefresh = resolve; });
    const resolver = vi.fn()
      .mockResolvedValueOnce({ url: 'https://audio.example.com/initial', refreshAfter: Date.now() + 1_000 })
      .mockReturnValueOnce(refreshResult);
    const { container } = render(<ListeningV2AudioBar {...audioProps} resolvePartAudioUrl={resolver} />);
    await act(async () => {});
    const audio = container.querySelector('audio')!;
    await act(async () => { vi.advanceTimersByTime(1_000); });
    expect(resolver).toHaveBeenCalledTimes(2);
    fireEvent.error(audio);
    fireEvent.error(audio);
    expect(screen.queryByRole('button', { name: 'Retry audio' })).not.toBeInTheDocument();

    await act(async () => { resolveRefresh(''); });
    expect(screen.getByRole('button', { name: 'Retry audio' })).toBeInTheDocument();
    expect(resolver).toHaveBeenCalledTimes(2);
  });

  it('propagates 409 course session reload errors during reactive error refresh', async () => {
    const onReload = vi.fn();
    const resolver = vi.fn()
      .mockResolvedValueOnce({ url: 'https://audio.example.com/initial' })
      .mockRejectedValueOnce(
        new ListeningV2DeliveryClientError(
          'course_session_reload_required_please_reload_page_answers_saved',
          409,
          'Please reload to continue — answers saved.',
        ),
      );

    const { container } = render(
      <ListeningV2AudioBar
        parts={SAMPLE_PARTS}
        playingPartNumber={1}
        audioPolicy={PRACTICE_POLICY}
        volume={1}
        onVolumeChange={() => {}}
        onPlayingPartChange={() => {}}
        onAllPartsCompleted={() => {}}
        resolvePartAudioUrl={resolver}
        onSessionReloadRequired={onReload}
        isActive
      />,
    );

    await waitFor(() => {
      expect(container.querySelector('audio')?.getAttribute('src')).toBe('https://audio.example.com/initial');
    });

    fireEvent.error(container.querySelector('audio')!);
    await waitFor(() => {
      expect(onReload).toHaveBeenCalledWith('Please reload to continue — answers saved.');
    });
  });

  it('does not resume explicitly paused audio on reactive error refresh and does not reset error budget on immediate play', async () => {
    const playSpy = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    const pauseSpy = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    const resolver = vi.fn()
      .mockResolvedValueOnce({ url: 'https://audio.example.com/u1' })
      .mockResolvedValueOnce({ url: 'https://audio.example.com/u2' })
      .mockResolvedValueOnce({ url: 'https://audio.example.com/u3' });

    const { container } = render(
      <ListeningV2AudioBar
        parts={SAMPLE_PARTS}
        playingPartNumber={1}
        audioPolicy={PRACTICE_POLICY}
        volume={1}
        onVolumeChange={() => {}}
        onPlayingPartChange={() => {}}
        onAllPartsCompleted={() => {}}
        resolvePartAudioUrl={resolver}
        isActive
      />,
    );

    const audio = container.querySelector('audio') as HTMLAudioElement;
    await waitFor(() => expect(audio.getAttribute('src')).toBe('https://audio.example.com/u1'));
    fireEvent.play(audio);
    playSpy.mockClear();

    // User pauses audio explicitly
    fireEvent.click(screen.getByRole('button', { name: 'Pause audio' }));
    expect(pauseSpy).toHaveBeenCalled();

    // Error triggers refresh #1 -> metadata loads -> must NOT call play() because user paused
    fireEvent.error(audio);
    await waitFor(() => expect(audio.getAttribute('src')).toBe('https://audio.example.com/u2'));
    fireEvent.loadedMetadata(audio);
    expect(playSpy).not.toHaveBeenCalled();

    // Immediate play followed by immediate errors (without sustained >=1.5s playback) must exhaust budget at 2
    fireEvent.play(audio);
    fireEvent.error(audio);
    await waitFor(() => expect(audio.getAttribute('src')).toBe('https://audio.example.com/u3'));
    fireEvent.play(audio);
    fireEvent.error(audio);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Retry audio' })).toBeInTheDocument();
    });
    expect(resolver).toHaveBeenCalledTimes(3);
  });
});
