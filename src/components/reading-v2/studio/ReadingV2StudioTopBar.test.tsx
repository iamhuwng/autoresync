import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createDefaultReadingV2StudioMetadata } from '../../../services/reading-v2/readingV2StudioMutations';
import { ReadingV2StudioTopBar } from './ReadingV2StudioTopBar';

describe('ReadingV2StudioTopBar', () => {
  const baseProps = {
    metadata: createDefaultReadingV2StudioMetadata({ title: 'Cambridge 18 Test 1', visibility: 'private' }),
    totalQuestions: 40,
    isPublishedRevision: false,
    publishState: 'idle' as const,
    saveState: 'saved' as const,
    saveBlocked: false,
    publishBlocked: false,
    workflowBusy: false,
    blockerCount: 2,
    suggestionCount: 1,
    importNoteCount: 3,
    theme: 'light' as const,
    sidebarCollapsed: false,
    onToggleTheme: vi.fn(),
    onExpandSidebar: vi.fn(),
    onBack: vi.fn(),
    onMetadataChange: vi.fn(),
    onOpenReviewIssues: vi.fn(),
    onNextReviewIssue: vi.fn(),
    onSaveDraft: vi.fn(),
    onPreview: vi.fn(),
    onPublish: vi.fn(),
  };

  it('renders inline title input, lifecycle subtitle, split issue chips, and explicit Save/Preview/Publish buttons', () => {
    const onMetadataChange = vi.fn();
    render(<ReadingV2StudioTopBar {...baseProps} onMetadataChange={onMetadataChange} />);

    const titleInput = screen.getByLabelText('Test title');
    expect(titleInput).toHaveValue('Cambridge 18 Test 1');
    fireEvent.change(titleInput, { target: { value: 'Cambridge 18 Test 2' } });
    expect(onMetadataChange).toHaveBeenCalledWith(expect.objectContaining({ title: 'Cambridge 18 Test 2' }));

    expect(screen.getByTestId('rv2-studio-lifecycle-subtitle')).toHaveTextContent('Private · Draft');
    expect(screen.getByTestId('rv2-studio-question-count')).toHaveTextContent('40 questions');
    expect(screen.getByTestId('rv2-review-chip-blockers')).toHaveTextContent('2');
    expect(screen.getByTestId('rv2-review-chip-suggestions')).toHaveTextContent('1');
    expect(screen.getByTestId('rv2-review-chip-notes')).toHaveTextContent('3');
    expect(screen.getByRole('button', { name: 'Save Draft' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Preview' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Publish' })).toBeEnabled();
  });

  it('shows published revision subtitle and disables Publish when blocked', () => {
    render(
      <ReadingV2StudioTopBar
        {...baseProps}
        isPublishedRevision
        publishBlocked
        sidebarCollapsed
      />,
    );

    expect(screen.getByTestId('rv2-studio-lifecycle-subtitle')).toHaveTextContent(
      'Draft visibility: Private · Live version stays active until you republish',
    );
    expect(screen.getByRole('button', { name: 'Publish' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Show passage sidebar' })).toBeInTheDocument();
  });

  it('hosts Visibility, full metadata fields, and theme toggle inside the Settings popover', () => {
    const onMetadataChange = vi.fn();
    const onToggleTheme = vi.fn();
    render(
      <ReadingV2StudioTopBar
        {...baseProps}
        onMetadataChange={onMetadataChange}
        onToggleTheme={onToggleTheme}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Test settings' }));
    expect(screen.getByTestId('rv2-studio-settings-popover')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Visibility'), { target: { value: 'public' } });
    expect(onMetadataChange).toHaveBeenCalledWith(expect.objectContaining({ visibility: 'public' }));

    fireEvent.change(screen.getByLabelText('Duration guidance'), { target: { value: '45' } });
    expect(onMetadataChange).toHaveBeenCalledWith(expect.objectContaining({ durationMinutes: 45 }));

    fireEvent.click(screen.getByTestId('rv2-studio-theme-toggle'));
    expect(onToggleTheme).toHaveBeenCalledOnce();

    // Editing tags commits immediately before Save Draft / outside-click dismissal
    fireEvent.change(screen.getByLabelText('Tags or topics'), { target: { value: 'fresh-tag, climate' } });
    expect(onMetadataChange).toHaveBeenCalledWith(expect.objectContaining({ tags: ['fresh-tag', 'climate'] }));
  });
});
