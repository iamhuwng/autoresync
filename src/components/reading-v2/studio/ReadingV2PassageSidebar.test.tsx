import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createBlankReadingV2Document, ensurePassageDocument } from '../../../services/reading-v2/readingV2StudioMutations';
import { ReadingV2PassageSidebar } from './ReadingV2PassageSidebar';

vi.mock('../../../services/r2Storage', () => ({
  default: { uploadImage: vi.fn().mockResolvedValue({ url: 'https://r2.test/passage-img.png' }) },
}));

describe('ReadingV2PassageSidebar', () => {
  it('renders passage tabs with Move Left/Right, Add, Remove, and Collapse controls', () => {
    const doc = ensurePassageDocument(createBlankReadingV2Document(), 2).document;
    const onSelectPassage = vi.fn();
    const onMovePassage = vi.fn();
    const onAddPassage = vi.fn();
    const onRemovePassage = vi.fn();
    const onCollapseSidebar = vi.fn();

    render(
      <ReadingV2PassageSidebar
        document={doc}
        passageSlots={[
          { passageNumber: 1, sectionId: doc.sectionIds[0], stimulusId: doc.sections[doc.sectionIds[0]!]?.stimulusIds[0], title: 'First', text: '', paragraphs: [], hasTitle: true, hasText: false, questionGroupCount: 0, questionCount: 0 },
          { passageNumber: 2, sectionId: doc.sectionIds[1], stimulusId: doc.sections[doc.sectionIds[1]!]?.stimulusIds[0], title: 'Second', text: '', paragraphs: [], hasTitle: true, hasText: false, questionGroupCount: 0, questionCount: 0 },
        ]}
        selectedPassageNumber={2}
        canEditPassageCollection
        onCollapseSidebar={onCollapseSidebar}
        onSelectPassage={onSelectPassage}
        onAddPassage={onAddPassage}
        onRemovePassage={onRemovePassage}
        onMovePassage={onMovePassage}
        onPassageTitleChange={vi.fn()}
        onPassageTextChange={vi.fn()}
        onDocumentChange={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Move Passage 2 left' }));
    expect(onMovePassage).toHaveBeenCalledWith(2, 'left');
    expect(screen.getByRole('button', { name: 'Move Passage 2 right' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Remove Passage 2' }));
    expect(onRemovePassage).toHaveBeenCalledWith(2);

    fireEvent.click(screen.getByRole('button', { name: '+ Add Passage' }));
    expect(onAddPassage).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: 'Hide passage sidebar' }));
    expect(onCollapseSidebar).toHaveBeenCalledOnce();
  });

  it('hides passage collection controls when revising an individual single passage', () => {
    const doc = createBlankReadingV2Document();
    render(
      <ReadingV2PassageSidebar
        document={doc}
        passageSlots={[
          { passageNumber: 1, sectionId: doc.sectionIds[0], stimulusId: doc.sections[doc.sectionIds[0]!]?.stimulusIds[0], title: 'Only', text: '', paragraphs: [], hasTitle: true, hasText: false, questionGroupCount: 0, questionCount: 0 },
        ]}
        selectedPassageNumber={1}
        canEditPassageCollection={false}
        onCollapseSidebar={vi.fn()}
        onSelectPassage={vi.fn()}
        onPassageTitleChange={vi.fn()}
        onPassageTextChange={vi.fn()}
        onDocumentChange={vi.fn()}
      />,
    );

    expect(screen.queryByRole('tablist', { name: 'Passage tabs' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add Passage/ })).not.toBeInTheDocument();
  });
});
