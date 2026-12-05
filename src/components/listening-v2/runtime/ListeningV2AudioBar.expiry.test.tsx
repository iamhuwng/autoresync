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

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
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
