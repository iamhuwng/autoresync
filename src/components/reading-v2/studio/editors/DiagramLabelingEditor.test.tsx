import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import r2StorageService from '../../../../services/r2Storage';
import { createReadingV2CanonicalFixture } from '../../../../services/reading-v2/fixtures/readingV2CanonicalFixtures';
import { deriveReadingV2VisibleNumbers } from '../../../../services/reading-v2/readingV2Numbering.service';
import type { ReadingV2Document } from '../../../../types/readingV2.types';
import { DiagramLabelingEditor } from './DiagramLabelingEditor';

vi.mock('../../../../services/r2Storage', () => ({
  default: {
    uploadImage: vi.fn(),
  },
}));

const renderDiagramEditor = (documentOverride?: ReadingV2Document) => {
  const document = documentOverride ?? createReadingV2CanonicalFixture('diagram-labeling');
  const taskGroup = Object.values(document.taskGroups)[0]!;
  const interactions = taskGroup.interactionIds.map((id) => document.interactions[id]!);
  const authoringNumbers = deriveReadingV2VisibleNumbers([taskGroup], document.interactions);
  const numberByInteractionId = new Map(authoringNumbers.map((entry) => [entry.interactionId, entry.displayNumber]));
  const onDocumentChange = vi.fn();
  const onInteractionChange = vi.fn();
  const onInteractionRemove = vi.fn();

  render(
    <DiagramLabelingEditor
      document={document}
      taskGroup={taskGroup}
      interactions={interactions}
      optionSets={document.optionSets}
      numberByInteractionId={numberByInteractionId}
      authoringNumbers={authoringNumbers}
      onTaskGroupChange={vi.fn()}
      onInteractionChange={onInteractionChange}
      onInteractionRemove={onInteractionRemove}
      onOptionSetChange={vi.fn()}
      onDocumentChange={onDocumentChange}
      onAddQuestion={vi.fn()}
    />,
  );

  return { document, taskGroup, onDocumentChange, onInteractionChange, onInteractionRemove };
};

describe('DiagramLabelingEditor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('supports URL source, pipe-delimited accepted answers, and numeric X%/Y% pin inputs', () => {
    const { onInteractionChange, onDocumentChange } = renderDiagramEditor();

    const editor = screen.getByLabelText('Diagram Labelling dedicated editor');
    expect(within(editor).getByLabelText('Diagram image preview')).toBeInTheDocument();

    fireEvent.click(within(editor).getByRole('button', { name: 'Use URL' }));
    fireEvent.change(within(editor).getByLabelText('Diagram image URL'), {
      target: { value: 'https://example.test/diagram.png' },
    });
    expect(onDocumentChange).toHaveBeenCalledWith(expect.objectContaining({ stimuli: expect.any(Object) }));

    fireEvent.change(within(editor).getByLabelText('Diagram answer for Question 1'), {
      target: { value: 'greenbelts | green belts' },
    });
    expect(onInteractionChange).toHaveBeenCalledWith(
      expect.objectContaining({
        scoringRule: expect.objectContaining({ acceptableAnswers: ['greenbelts', 'green belts'] }),
      }),
    );

    fireEvent.change(within(editor).getByLabelText('Question 1 X percent'), { target: { value: '42' } });
    const coordDoc = onDocumentChange.mock.calls.at(-1)?.[0] as ReadingV2Document;
    const diagram = Object.values(coordDoc.stimuli).find((s) => s.content.kind === 'diagram-content');
    expect(diagram?.content.kind === 'diagram-content' && diagram.content.hotspots[0]?.xPercent).toBe(42);
  });

  it('uploads diagram image via durable R2 storage service', async () => {
    vi.mocked(r2StorageService.uploadImage).mockResolvedValueOnce({ url: 'https://r2.test/diagram.png' } as never);
    const { onDocumentChange, document } = renderDiagramEditor();
    const file = new File(['image'], 'diagram.png', { type: 'image/png' });

    fireEvent.click(screen.getByRole('button', { name: 'Upload file' }));
    fireEvent.change(screen.getByLabelText('Diagram image file'), { target: { files: [file] } });

    await waitFor(() => expect(onDocumentChange).toHaveBeenCalled());
    const nextDoc = onDocumentChange.mock.lastCall?.[0] as ReadingV2Document;
    const diagram = Object.values(nextDoc.stimuli).find((item) => item.content.kind === 'diagram-content');
    expect(r2StorageService.uploadImage).toHaveBeenCalledWith(file);
    expect(diagram?.content).toEqual(expect.objectContaining({ imageUrl: 'https://r2.test/diagram.png' }));
    expect(nextDoc.sectionIds).toEqual(document.sectionIds);
  });

  it('places pins via click-on-image and avoids stacking new pins at 50/50', () => {
    const doc = createReadingV2CanonicalFixture('diagram-labeling');
    const tg = Object.values(doc.taskGroups)[0]!;
    const stim = Object.values(doc.stimuli).find((s) => s.content.kind === 'diagram-content')!;
    const withImageDoc: ReadingV2Document = {
      ...doc,
      stimuli: {
        ...doc.stimuli,
        [stim.stimulusId]: {
          ...stim,
          content: {
            ...stim.content,
            kind: 'diagram-content',
            imageUrl: 'https://example.test/diagram.png',
            hotspots: [{ anchorId: stim.content.hotspots[0]!.anchorId, label: 'Question 1', xPercent: 50, yPercent: 50 }],
          },
        },
      },
    };
    const { onDocumentChange } = renderDiagramEditor(withImageDoc);

    const stage = screen.getByTestId(`rv2-diagram-stage-${tg.taskGroupId}`);
    vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 200,
      height: 100,
      right: 200,
      bottom: 100,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    fireEvent.click(stage, { clientX: 60, clientY: 40 });
    const clickedDoc = onDocumentChange.mock.calls.at(-1)?.[0] as ReadingV2Document;
    const clickedDiagram = Object.values(clickedDoc.stimuli).find((s) => s.content.kind === 'diagram-content');
    expect(clickedDiagram?.content.kind === 'diagram-content' && clickedDiagram.content.hotspots[0]).toEqual(
      expect.objectContaining({ xPercent: 30, yPercent: 40 }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Add answer field' }));
    const addedDoc = onDocumentChange.mock.calls.at(-1)?.[0] as ReadingV2Document;
    const addedDiagram = Object.values(addedDoc.stimuli).find((s) => s.content.kind === 'diagram-content');
    const addedHotspot = addedDiagram?.content.kind === 'diagram-content' ? addedDiagram.content.hotspots.at(-1) : undefined;
    expect(addedHotspot).toBeDefined();
    expect(addedHotspot?.xPercent !== 50 || addedHotspot?.yPercent !== 50).toBe(true);
  });

  it('invalidates a pending R2 upload when the teacher switches to Use URL and enters a newer image URL', async () => {
    let resolveUpload!: (value: { url: string }) => void;
    vi.mocked(r2StorageService.uploadImage).mockImplementationOnce(
      () => new Promise((resolve) => { resolveUpload = resolve; }) as never,
    );
    const { onDocumentChange } = renderDiagramEditor();
    const file = new File(['image'], 'stale.png', { type: 'image/png' });

    fireEvent.click(screen.getByRole('button', { name: 'Upload file' }));
    fireEvent.change(screen.getByLabelText('Diagram image file'), { target: { files: [file] } });

    fireEvent.click(screen.getByRole('button', { name: 'Use URL' }));
    fireEvent.change(screen.getByLabelText('Diagram image URL'), {
      target: { value: 'https://example.test/newer-manual.png' },
    });
    const callsAfterUrl = onDocumentChange.mock.calls.length;

    resolveUpload({ url: 'https://r2.test/stale-upload.png' });
    await Promise.resolve();
    await Promise.resolve();

    expect(onDocumentChange).toHaveBeenCalledTimes(callsAfterUrl);
  });
});
