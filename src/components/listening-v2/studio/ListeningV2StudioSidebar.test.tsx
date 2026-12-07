import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ListeningV2Part } from '../../../types/listeningV2.types';
import type { UseDraftAudioPreviewResult } from './useDraftAudioPreview';
import {
  ListeningV2MiniAudioStrip,
  ListeningV2StudioSidebar,
} from './ListeningV2StudioSidebar';

vi.mock('@/components/modern', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
}));

function makePart(overrides?: Partial<ListeningV2Part>): ListeningV2Part {
  return {
    partId: 'part_1',
    partNumber: 1,
    title: 'Crime Report Form',
    audio: {
      audioUrl: 'https://cdn.example.com/cam14_t1_part1.mp3',
      waitTimeBefore: 2,
      playLimit: 1,
    },
    transcript: [
      {
        segmentId: 'seg_1',
        startSeconds: 28,
        speaker: 'Officer',
        text: 'Could I take your contact number? It is 219 442 9785.',
      },
      {
        segmentId: 'seg_2',
        startSeconds: 74,
        speaker: 'Louise',
        text: 'The bag was taken on 10 September near the station.',
      },
    ],
    taskGroupIds: [],
    ...overrides,
  };
}

function makePlayer(overrides?: Partial<UseDraftAudioPreviewResult>): UseDraftAudioPreviewResult {
  return {
    audioRef: { current: null },
    src: 'https://cdn.example.com/cam14_t1_part1.mp3',
    status: 'ready',
    error: null,
    playing: false,
    currentTime: 74,
    duration: 332,
    playbackRate: 1,
    play: vi.fn(async () => {}),
    pause: vi.fn(),
    togglePlay: vi.fn(async () => {}),
    seekTo: vi.fn(async () => {}),
    skipBy: vi.fn(async () => {}),
    setPlaybackRate: vi.fn(),
    retry: vi.fn(),
    audioEventHandlers: {
      onPlay: vi.fn(),
      onPause: vi.fn(),
      onEnded: vi.fn(),
      onTimeUpdate: vi.fn(),
      onLoadedMetadata: vi.fn(),
      onDurationChange: vi.fn(),
      onError: vi.fn(),
    },
    ...overrides,
  };
}

describe('ListeningV2StudioSidebar & MiniAudioStrip', () => {
  it('renders audio controls, options disclosure (part-only ieltsPartType), and live side-by-side transcript with seek & search', () => {
    const player = makePlayer();
    const onChangeIeltsPartType = vi.fn();
    const onRequestChooseAudio = vi.fn();
    const onUpdatePart = vi.fn();
    const onCollapseSidebar = vi.fn();

    render(
      <ListeningV2StudioSidebar
        part={makePart()}
        scopeMode="part"
        ieltsPartType={2}
        onChangeIeltsPartType={onChangeIeltsPartType}
        player={player}
        onCollapseSidebar={onCollapseSidebar}
        onRequestChooseAudio={onRequestChooseAudio}
        onUpdatePart={onUpdatePart}
        onOpenTranscriptImport={vi.fn()}
      />,
    );

    expect(screen.getByTestId('lisv2-audio-ribbon-time')).toHaveTextContent('01:14 / 05:32');
    expect(screen.getByText('cam14_t1_part1')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Play audio' }));
    expect(player.togglePlay).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Rewind 5 seconds' }));
    expect(player.skipBy).toHaveBeenCalledWith(-5);

    fireEvent.click(screen.getByRole('button', { name: 'Playback speed 1x' }));
    expect(player.setPlaybackRate).toHaveBeenCalledWith(1.25);

    // Options disclosure shows IELTS Part Type in part scope
    fireEvent.click(screen.getByTestId('lisv2-audio-settings-btn'));
    const opts = screen.getByTestId('lisv2-audio-settings-popover');
    const partTypeSelect = within(opts).getByLabelText('IELTS Part Type');
    expect(partTypeSelect).toHaveValue('2');
    fireEvent.change(partTypeSelect, { target: { value: '3' } });
    expect(onChangeIeltsPartType).toHaveBeenCalledWith(3);

    // Clicking transcript timestamp seeks audio
    fireEvent.click(screen.getByRole('button', { name: 'Seek audio to 01:14' }));
    expect(player.seekTo).toHaveBeenCalledWith(74);

    // Search highlights matching segment
    fireEvent.change(screen.getByLabelText('Search transcript'), { target: { value: '10 September' } });
    expect(screen.getByTestId('lisv2-transcript-seg-seg_2')).toHaveAttribute('data-match', 'true');
    expect(screen.getByTestId('lisv2-transcript-seg-seg_1')).toHaveAttribute('data-match', 'false');

    // Keyboard tab navigation between View and Edit modes
    const viewTab = screen.getByRole('tab', { name: 'View' });
    fireEvent.keyDown(viewTab, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Edit' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('lisv2-transcript-edit-seg_1')).toBeInTheDocument();

    // Collapse sidebar button works (Back to Materials lives canonically in ListeningV2StudioTopBar)
    fireEvent.click(screen.getByTestId('lisv2-toggle-sidebar-btn'));
    expect(onCollapseSidebar).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Back to Materials' })).not.toBeInTheDocument();
  });

  it('omits IELTS Part Type in full-test scope and renders syncing/empty states', () => {
    const player = makePlayer({ status: 'syncing', src: null });
    render(
      <ListeningV2StudioSidebar
        part={makePart()}
        scopeMode="full-test"
        player={player}
        onCollapseSidebar={vi.fn()}
        onRequestChooseAudio={vi.fn()}
        onUpdatePart={vi.fn()}
      />,
    );

    expect(screen.getByTestId('lisv2-audio-syncing-lock')).toHaveTextContent('Syncing audio…');
    fireEvent.click(screen.getByTestId('lisv2-audio-settings-btn'));
    expect(screen.queryByLabelText('IELTS Part Type')).not.toBeInTheDocument();
  });

  it('uses the new Find request after leaving Edit mode and still highlights without playable audio', () => {
    const player = makePlayer();
    const props = {
      part: makePart(),
      player,
      onCollapseSidebar: vi.fn(),
      onRequestChooseAudio: vi.fn(),
      onUpdatePart: vi.fn(),
    };
    const { rerender } = render(<ListeningV2StudioSidebar {...props} />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'contact number' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Edit' }));
    rerender(<ListeningV2StudioSidebar {...props} initialSearchQuery="10 September" searchTriggerToken={1} />);

    expect(screen.getByRole('tab', { name: 'View' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('searchbox')).toHaveValue('10 September');
    expect(player.seekTo).toHaveBeenCalledExactlyOnceWith(74);

    const emptyPlayer = makePlayer({ status: 'empty', src: null });
    rerender(<ListeningV2StudioSidebar {...props} player={emptyPlayer} initialSearchQuery="contact number" searchTriggerToken={2} />);
    expect(screen.getByTestId('lisv2-transcript-seg-seg_1')).toHaveAttribute('data-match', 'true');
    expect(screen.getByRole('button', { name: 'Seek audio to 00:28' })).toBeDisabled();
    expect(emptyPlayer.seekTo).not.toHaveBeenCalled();

    rerender(<ListeningV2StudioSidebar {...props} initialSearchQuery="unmatched phrase" searchTriggerToken={3} />);
    expect(screen.getByRole('status')).toHaveTextContent('No matching transcript lines found.');
    expect(player.seekTo).toHaveBeenCalledTimes(1);
  });

  it('renders frosted Mini Audio Strip when sidebar is collapsed and re-expands on click', () => {
    const player = makePlayer({ playing: true });
    const onExpandSidebar = vi.fn();
    render(
      <ListeningV2MiniAudioStrip
        part={makePart()}
        player={player}
        onExpandSidebar={onExpandSidebar}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Pause audio' }));
    expect(player.togglePlay).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('lisv2-show-sidebar-btn'));
    expect(onExpandSidebar).toHaveBeenCalledTimes(1);
  });

  it('opens Audio Options in a floating portal popover, preserves input focus while typing, and supports presets, Escape, outside click, and part switch', () => {
    const player = makePlayer();
    const onRequestChooseAudio = vi.fn();

    const onTrackAction = vi.fn();
    function ControlledSidebarHarness({ currentPart }: { currentPart: ListeningV2Part }) {
      const [audio, setAudio] = React.useState(currentPart.audio);
      const part = { ...currentPart, audio };
      return (
        <div className="lisv2-studio-root">
          <ListeningV2StudioSidebar
            part={part}
            scopeMode="part"
            ieltsPartType={4}
            onChangeIeltsPartType={vi.fn()}
            player={player}
            onCollapseSidebar={vi.fn()}
            onRequestChooseAudio={onRequestChooseAudio}
            onUpdatePart={(updater) => setAudio((prev) => updater({ ...currentPart, audio: prev }).audio)}
            onTrackAction={onTrackAction}
          />
          <button type="button" data-testid="outside-target">Outside</button>
        </div>
      );
    }

    const { rerender } = render(<ControlledSidebarHarness currentPart={makePart()} />);
    const optionsBtn = screen.getByTestId('lisv2-audio-settings-btn');
    fireEvent.click(optionsBtn);

    const popover = screen.getByTestId('lisv2-audio-settings-popover');
    const audioRibbon = screen.getByTestId('lisv2-part-audio-ribbon');
    expect(audioRibbon.contains(popover)).toBe(false);
    expect(popover).toHaveAttribute('role', 'dialog');
    expect(popover).toHaveAccessibleName('Part 4 audio settings');

    // Typing in Lead-in delay must NOT steal focus across controlled re-renders
    const waitInput = within(popover).getByRole('spinbutton', { name: /Lead-in delay/i });
    waitInput.focus();
    expect(waitInput).toHaveFocus();
    fireEvent.change(waitInput, { target: { value: '12' } });
    expect(waitInput).toHaveValue(12);
    expect(waitInput).toHaveFocus();

    // Presets + Clear work cleanly
    fireEvent.click(within(popover).getByRole('button', { name: '5s' }));
    expect(waitInput).toHaveValue(5);
    const clearDelay = within(popover).getByRole('button', { name: 'Clear lead-in delay' });
    clearDelay.focus();
    fireEvent.click(clearDelay);
    expect(waitInput).toHaveValue(null);
    expect(waitInput).toHaveFocus();

    const limitInput = within(popover).getByRole('spinbutton', { name: /Max plays/i });
    fireEvent.click(within(popover).getByRole('button', { name: '2×' }));
    expect(limitInput).toHaveValue(2);
    const clearLimit = within(popover).getByRole('button', { name: 'Clear max plays limit' });
    clearLimit.focus();
    fireEvent.click(clearLimit);
    expect(limitInput).toHaveValue(null);
    expect(limitInput).toHaveFocus();
    expect(onTrackAction).toHaveBeenCalledWith('listeningV2StudioClearAudioSetting', { partNumber: 1, setting: 'waitTimeBefore' });
    expect(onTrackAction).toHaveBeenCalledWith('listeningV2StudioClearAudioSetting', { partNumber: 1, setting: 'playLimit' });

    // Escape closes popover and restores focus to Options button
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('lisv2-audio-settings-popover')).not.toBeInTheDocument();
    expect(optionsBtn).toHaveFocus();

    // Outside pointerdown closes popover
    fireEvent.click(optionsBtn);
    expect(screen.getByTestId('lisv2-audio-settings-popover')).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByTestId('outside-target'));
    expect(screen.queryByTestId('lisv2-audio-settings-popover')).not.toBeInTheDocument();

    // Change Recording closes popover and triggers chooser
    fireEvent.click(optionsBtn);
    fireEvent.click(within(screen.getByTestId('lisv2-audio-settings-popover')).getByRole('button', { name: 'Change Recording' }));
    expect(screen.queryByTestId('lisv2-audio-settings-popover')).not.toBeInTheDocument();
    expect(onRequestChooseAudio).toHaveBeenCalledTimes(1);

    // Switching part.partId closes an open popover
    fireEvent.click(optionsBtn);
    expect(screen.getByTestId('lisv2-audio-settings-popover')).toBeInTheDocument();
    rerender(<ControlledSidebarHarness currentPart={makePart({ partId: 'part-2', partNumber: 2 })} />);
    expect(screen.getByTestId('lisv2-audio-settings-btn')).toBe(optionsBtn);
    expect(screen.queryByTestId('lisv2-audio-settings-popover')).not.toBeInTheDocument();
  });
});
