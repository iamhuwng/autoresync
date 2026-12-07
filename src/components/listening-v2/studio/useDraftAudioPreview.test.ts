import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListeningV2Part } from '../../../types/listeningV2.types';
import { EXPIRY_REFRESH_LEAD_MS, useDraftAudioPreview } from './useDraftAudioPreview';

const mocks = vi.hoisted(() => ({
  previewDraft: vi.fn(),
  optedIn: vi.fn(() => true),
  resolveOrigin: vi.fn(() => 'http://localhost:8787' as string | null),
}));

vi.mock('../../../services/externalAudioClient', async () => {
  const actual = await vi.importActual<typeof import('../../../services/externalAudioClient')>(
    '../../../services/externalAudioClient',
  );
  return {
    ...actual,
    externalAudioAuthoringOptedIn: () => mocks.optedIn(),
    resolveExternalAudioOrigin: () => mocks.resolveOrigin(),
    createExternalAudioClient: () => ({
      previewDraft: (...args: unknown[]) => mocks.previewDraft(...args),
    }),
  };
});

function makePart(overrides: Partial<ListeningV2Part> = {}): ListeningV2Part {
  return {
    partId: 'part-1',
    partNumber: 1,
    title: 'Part 1',
    taskGroupIds: [],
    ...overrides,
  };
}

function attachFakeAudioEl(ref: React.RefObject<HTMLAudioElement | null>) {
  const playMock = vi.fn(async () => {});
  const pauseMock = vi.fn();
  const fakeEl = {
    currentTime: 0,
    duration: 180,
    playbackRate: 1,
    src: '',
    play: playMock,
    pause: pauseMock,
  } as unknown as HTMLAudioElement;
  (ref as { current: HTMLAudioElement | null }).current = fakeEl;
  return { fakeEl, playMock, pauseMock };
}

describe('useDraftAudioPreview', () => {
  beforeEach(() => {
    mocks.optedIn.mockReturnValue(true);
    mocks.resolveOrigin.mockReturnValue('http://localhost:8787');
    mocks.previewDraft.mockReset();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('gates previewDraft on syncingAudioSlots and fetches automatically once slot clears', async () => {
    const part = makePart({
      partNumber: 2,
      partId: 'part-2',
      audio: {
        audioUrl: '',
        externalAudio: { assetId: '11111111-1111-4111-8111-111111111111', scope: 'section' },
      },
    });
    mocks.previewDraft.mockResolvedValue({
      url: 'https://b2.example/part2.mp3',
      expiresAt: Date.now() + 120_000,
    });

    const { result, rerender } = renderHook(
      ({ syncing }: { syncing: readonly (1 | 2 | 3 | 4)[] }) =>
        useDraftAudioPreview({
          draftId: 'draft-1',
          part,
          syncingAudioSlots: syncing,
          getIdToken: async () => 'token',
        }),
      { initialProps: { syncing: [2] as readonly (1 | 2 | 3 | 4)[] } },
    );

    expect(result.current.status).toBe('syncing');
    expect(mocks.previewDraft).not.toHaveBeenCalled();

    rerender({ syncing: [] });

    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.src).toBe('https://b2.example/part2.mp3');
    expect(mocks.previewDraft).toHaveBeenCalledTimes(1);
    expect(mocks.previewDraft).toHaveBeenCalledWith(
      { testType: 'ielts-listening', draftId: 'draft-1', sectionId: 'part-2' },
      '11111111-1111-4111-8111-111111111111',
      expect.any(AbortSignal),
    );
  });

  it('handles legacy direct URLs, legacy assetId without externalAudio, and opt-out cleanly', async () => {
    // 1. Direct streamUrl / audioUrl
    const directPart = makePart({
      audio: { audioUrl: 'https://cdn.example/legacy.mp3', streamUrl: 'https://cdn.example/stream.mp3' },
    });
    const { result: directResult } = renderHook(() =>
      useDraftAudioPreview({ draftId: 'draft-1', part: directPart }),
    );
    expect(directResult.current.status).toBe('ready');
    expect(directResult.current.src).toBe('https://cdn.example/stream.mp3');
    expect(mocks.previewDraft).not.toHaveBeenCalled();

    // 2. Legacy assetId without externalAudio
    mocks.previewDraft.mockResolvedValueOnce({
      url: 'https://b2.example/legacy-asset.mp3',
      expiresAt: Date.now() + 120_000,
    });
    const legacyAssetPart = makePart({
      audio: { audioUrl: '', assetId: '22222222-2222-4222-8222-222222222222' },
    });
    const { result: legacyAssetResult } = renderHook(() =>
      useDraftAudioPreview({
        draftId: 'draft-1',
        part: legacyAssetPart,
        getIdToken: async () => 'token',
      }),
    );
    await waitFor(() => expect(legacyAssetResult.current.status).toBe('ready'));
    expect(legacyAssetResult.current.src).toBe('https://b2.example/legacy-asset.mp3');

    // 3. externalAudioAuthoringOptedIn === false → unavailable when external audio has no direct URL
    mocks.optedIn.mockReturnValue(false);
    const optedOutPart = makePart({
      audio: {
        audioUrl: '',
        externalAudio: { assetId: '33333333-3333-4333-8333-333333333333', scope: 'section' },
      },
    });
    const { result: optedOutResult } = renderHook(() =>
      useDraftAudioPreview({ draftId: 'draft-1', part: optedOutPart }),
    );
    expect(optedOutResult.current.status).toBe('unavailable');
    expect(optedOutResult.current.src).toBeNull();
  });

  it('refreshes an expiring signed URL once on play/seek/skip, restores currentTime, and prevents infinite error loops', async () => {
    const part = makePart({
      audio: {
        audioUrl: '',
        externalAudio: { assetId: '44444444-4444-4444-8444-444444444444', scope: 'section' },
      },
    });
    // First URL is already inside the 10s expiry window.
    mocks.previewDraft
      .mockResolvedValueOnce({
        url: 'https://b2.example/expired.mp3',
        expiresAt: Date.now() + EXPIRY_REFRESH_LEAD_MS - 1_000,
      })
      .mockResolvedValueOnce({
        url: 'https://b2.example/refreshed.mp3',
        expiresAt: Date.now() + 120_000,
      });

    const { result } = renderHook(() =>
      useDraftAudioPreview({
        draftId: 'draft-1',
        part,
        getIdToken: async () => 'token',
      }),
    );

    await waitFor(() => expect(result.current.status).toBe('ready'));
    const { fakeEl, playMock } = attachFakeAudioEl(result.current.audioRef);

    // Seek to 42s while expired → refreshes once and restores 42s when new src loads metadata.
    await act(async () => {
      await result.current.seekTo(42);
    });

    expect(mocks.previewDraft).toHaveBeenCalledTimes(2);
    expect(result.current.src).toBe('https://b2.example/refreshed.mp3');
    expect(result.current.currentTime).toBe(42);

    await act(async () => {
      result.current.audioEventHandlers.onLoadedMetadata();
    });
    expect(fakeEl.currentTime).toBe(42);

    // Play now uses the fresh URL without another previewDraft call.
    await act(async () => {
      await result.current.play();
    });
    expect(mocks.previewDraft).toHaveBeenCalledTimes(2);
    expect(playMock).toHaveBeenCalledTimes(1);

    // Media error on a non-expired URL does NOT loop; sets error state cleanly.
    act(() => {
      result.current.audioEventHandlers.onError();
    });
    expect(result.current.status).toBe('error');
    expect(mocks.previewDraft).toHaveBeenCalledTimes(2);
  });

  it('bounds media error refresh to at most once when expired and stops on revoked asset failure', async () => {
    const part = makePart({
      audio: {
        audioUrl: '',
        externalAudio: { assetId: '55555555-5555-4555-8555-555555555555', scope: 'section' },
      },
    });
    mocks.previewDraft
      .mockResolvedValueOnce({
        url: 'https://b2.example/soon-expired.mp3',
        expiresAt: Date.now() - 500,
      })
      .mockRejectedValueOnce(new Error('revoked'));

    const { result } = renderHook(() =>
      useDraftAudioPreview({
        draftId: 'draft-1',
        part,
        getIdToken: async () => 'token',
      }),
    );

    await waitFor(() => expect(result.current.status).toBe('ready'));
    attachFakeAudioEl(result.current.audioRef);

    act(() => {
      result.current.audioEventHandlers.onError();
    });

    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(mocks.previewDraft).toHaveBeenCalledTimes(2);

    // Triggering onError a second time does not re-fetch infinitely.
    act(() => {
      result.current.audioEventHandlers.onError();
    });
    expect(mocks.previewDraft).toHaveBeenCalledTimes(2);
  });

  it('resets playhead only when switching Parts or changing audio, not on unrelated part edits', async () => {
    const initialPart = makePart({
      partId: 'part-1',
      partNumber: 1,
      title: 'Original Title',
      audio: { audioUrl: 'https://cdn.example/part1.mp3' },
    });

    const { result, rerender } = renderHook(
      ({ part }: { part: ListeningV2Part }) =>
        useDraftAudioPreview({ draftId: 'draft-1', part }),
      { initialProps: { part: initialPart } },
    );

    const { fakeEl, pauseMock } = attachFakeAudioEl(result.current.audioRef);

    await act(async () => {
      await result.current.seekTo(35);
    });
    expect(result.current.currentTime).toBe(35);

    // Unrelated part edit (e.g., title or taskGroupIds change) must NOT pause or reset playhead.
    rerender({
      part: {
        ...initialPart,
        title: 'Updated Title',
        taskGroupIds: ['g1'],
      },
    });
    expect(result.current.currentTime).toBe(35);
    expect(pauseMock).not.toHaveBeenCalled();

    // Switching to Part 2 pauses and resets playhead to 0.
    rerender({
      part: makePart({
        partId: 'part-2',
        partNumber: 2,
        audio: { audioUrl: 'https://cdn.example/part2.mp3' },
      }),
    });
    expect(pauseMock).toHaveBeenCalledTimes(1);
    expect(fakeEl.currentTime).toBe(0);
    expect(result.current.currentTime).toBe(0);
  });

  it('does not carry over previous Part playhead when switching to a Part that is currently syncing', async () => {
    const part1 = makePart({
      partId: 'part-1',
      partNumber: 1,
      audio: { audioUrl: 'https://cdn.example/part1.mp3' },
    });
    const part2 = makePart({
      partId: 'part-2',
      partNumber: 2,
      audio: { audioUrl: 'https://cdn.example/part2.mp3' },
    });

    const { result, rerender } = renderHook(
      ({ part, syncing }: { part: ListeningV2Part; syncing: readonly (1 | 2 | 3 | 4)[] }) =>
        useDraftAudioPreview({ draftId: 'draft-1', part, syncingAudioSlots: syncing }),
      { initialProps: { part: part1, syncing: [] as readonly (1 | 2 | 3 | 4)[] } },
    );

    const { fakeEl } = attachFakeAudioEl(result.current.audioRef);

    await act(async () => {
      await result.current.seekTo(30);
    });
    expect(result.current.currentTime).toBe(30);

    // Switch to Part 2 while Part 2 is syncing
    rerender({ part: part2, syncing: [2] });
    expect(result.current.status).toBe('syncing');
    expect(result.current.currentTime).toBe(0);

    // Sync completes and metadata loads: playhead must stay at 0, never restoring Part 1's 30s
    rerender({ part: part2, syncing: [] });
    await act(async () => {
      result.current.audioEventHandlers.onLoadedMetadata();
    });
    expect(result.current.status).toBe('ready');
    expect(fakeEl.currentTime).toBe(0);
    expect(result.current.currentTime).toBe(0);
  });

  it('pauses audio when sync lock engages and respects pause or seek during an in-flight signed-URL refresh', async () => {
    const part = makePart({
      partNumber: 1,
      partId: 'part-1',
      audio: {
        audioUrl: '',
        externalAudio: { assetId: '66666666-6666-4666-8666-666666666666', scope: 'section' },
      },
    });

    let resolveRefresh!: (val: { url: string; expiresAt: number }) => void;
    mocks.previewDraft
      .mockResolvedValueOnce({
        url: 'https://b2.example/initial-expired.mp3',
        expiresAt: Date.now() - 1000,
      })
      .mockImplementationOnce(
        () =>
          new Promise<{ url: string; expiresAt: number }>((resolve) => {
            resolveRefresh = resolve;
          }),
      );

    const { result, rerender } = renderHook(
      ({ syncing }: { syncing: readonly (1 | 2 | 3 | 4)[] }) =>
        useDraftAudioPreview({
          draftId: 'draft-1',
          part,
          syncingAudioSlots: syncing,
          getIdToken: async () => 'token',
        }),
      { initialProps: { syncing: [] as readonly (1 | 2 | 3 | 4)[] } },
    );

    await waitFor(() => expect(result.current.status).toBe('ready'));
    const { fakeEl, playMock, pauseMock } = attachFakeAudioEl(result.current.audioRef);

    // Start play() on an expired URL -> triggers in-flight refresh
    let playPromise!: Promise<void>;
    act(() => {
      playPromise = result.current.play();
    });

    // While refresh is in flight, user seeks to 55s AND pauses (e.g. opens Preview)
    await act(async () => {
      await result.current.seekTo(55);
      result.current.pause();
    });

    // Now resolve the refresh and fire loadedmetadata: it must seek to 55s and NOT auto-resume playback
    await act(async () => {
      resolveRefresh({
        url: 'https://b2.example/refreshed-after-pause.mp3',
        expiresAt: Date.now() + 120_000,
      });
      await playPromise;
    });
    await act(async () => {
      result.current.audioEventHandlers.onLoadedMetadata();
    });

    expect(fakeEl.currentTime).toBe(55);
    expect(playMock).not.toHaveBeenCalled();
    expect(result.current.playing).toBe(false);

    // Engaging sync lock explicitly pauses audio and preserves playhead
    pauseMock.mockClear();
    rerender({ syncing: [1] });
    expect(result.current.status).toBe('syncing');
    expect(pauseMock).toHaveBeenCalledTimes(1);
    expect(result.current.currentTime).toBe(55);
  });
});
