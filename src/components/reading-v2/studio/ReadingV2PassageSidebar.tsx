import { useRef, useState } from 'react';
import r2StorageService from '../../../services/r2Storage';
import {
  readingV2Ids,
  type ReadingV2Document,
  type ReadingV2PassageParagraph,
  type ReadingV2StimulusNode,
} from '../../../types/readingV2.types';
import { toast } from '../../modern/ToastNotification';
import { ReadingV2PassageEditor } from './ReadingV2PassageEditor';
import type { ReadingV2BuildPassageSlot } from './ReadingV2BuildWorkspace';

type MediaStimulus = ReadingV2StimulusNode & {
  readonly kind: 'media';
  readonly content: Extract<ReadingV2StimulusNode['content'], { readonly kind: 'media-content' }>;
};

const isMediaStimulus = (stimulus: ReadingV2StimulusNode | undefined): stimulus is MediaStimulus =>
  stimulus?.kind === 'media' && stimulus.content.kind === 'media-content';

export interface ReadingV2PassageSidebarProps {
  readonly document: ReadingV2Document;
  readonly passageSlots: readonly ReadingV2BuildPassageSlot[];
  readonly selectedPassageNumber: number;
  readonly canEditPassageCollection: boolean;
  readonly editingLocked?: boolean;
  readonly passageFocusRequest?: number;
  readonly selectedAnchorLabel?: string;
  readonly onCollapseSidebar: () => void;
  readonly onSelectPassage: (passageNumber: number) => void;
  readonly onAddPassage?: () => void;
  readonly onRemovePassage?: (passageNumber: number) => void;
  readonly onMovePassage?: (passageNumber: number, direction: 'left' | 'right') => void;
  readonly onPassageTitleChange: (passageNumber: number, title: string) => void;
  readonly onPassageTextChange: (
    passageNumber: number,
    paragraphs: readonly ReadingV2PassageParagraph[],
  ) => boolean | void;
  readonly onDocumentChange: (document: ReadingV2Document) => void;
  readonly onPassageEditorAction?: (
    action: string,
    metadata?: Record<string, string | number | boolean | undefined>,
  ) => void;
}

export function ReadingV2PassageSidebar({
  document,
  passageSlots,
  selectedPassageNumber,
  canEditPassageCollection,
  editingLocked = false,
  passageFocusRequest = 0,
  selectedAnchorLabel,
  onCollapseSidebar,
  onSelectPassage,
  onAddPassage,
  onRemovePassage,
  onMovePassage,
  onPassageTitleChange,
  onPassageTextChange,
  onDocumentChange,
  onPassageEditorAction,
}: ReadingV2PassageSidebarProps) {
  const [uploadingImageBlockId, setUploadingImageBlockId] = useState<string | null>(null);
  const documentRef = useRef(document);
  documentRef.current = document;

  const selectedPassage =
    passageSlots.find((slot) => slot.passageNumber === selectedPassageNumber) ?? passageSlots[0];
  const selectedSection = selectedPassage?.sectionId
    ? document.sections[readingV2Ids.sectionId(selectedPassage.sectionId)]
    : undefined;
  const imageBlocks = selectedSection
    ? selectedSection.stimulusIds
        .map((stimulusId) => document.stimuli[stimulusId])
        .filter(isMediaStimulus)
    : [];

  const reservedAnchorIds = selectedPassage?.stimulusId
    ? Object.values(document.anchors)
        .filter((anchor) => anchor.stimulusId !== selectedPassage.stimulusId)
        .map((anchor) => anchor.anchorId)
    : Object.keys(document.anchors);

  const addPassageImageBlock = () => {
    if (!selectedSection) return;
    const base = `${selectedSection.sectionId}-image-${imageBlocks.length + 1}`;
    let stimulusId = readingV2Ids.stimulusId(base);
    let suffix = 2;
    while (document.stimuli[stimulusId]) {
      stimulusId = readingV2Ids.stimulusId(`${base}-${suffix}`);
      suffix += 1;
    }

    onDocumentChange({
      ...document,
      sections: {
        ...document.sections,
        [selectedSection.sectionId]: {
          ...selectedSection,
          stimulusIds: [...selectedSection.stimulusIds, stimulusId],
        },
      },
      stimuli: {
        ...document.stimuli,
        [stimulusId]: {
          stimulusId,
          kind: 'media',
          title: `Passage ${selectedPassageNumber} image`,
          content: { kind: 'media-content', mediaUrl: '', alt: '', caption: '', source: '' },
          anchorIds: [],
        },
      },
    });
    onPassageEditorAction?.('image-block-created', {
      passageNumber: selectedPassageNumber,
      stimulusId,
    });
  };

  const updateImageBlock = (
    stimulusId: string,
    updater: (stimulus: MediaStimulus) => MediaStimulus,
    outcome: string,
  ) => {
    const currentDoc = documentRef.current;
    const currentStimulus = currentDoc.stimuli[stimulusId];
    if (!isMediaStimulus(currentStimulus)) return;
    const nextStimulus = updater(currentStimulus);
    onDocumentChange({
      ...currentDoc,
      stimuli: { ...currentDoc.stimuli, [nextStimulus.stimulusId]: nextStimulus },
    });
    onPassageEditorAction?.(outcome, {
      passageNumber: selectedPassageNumber,
      stimulusId: nextStimulus.stimulusId,
    });
  };

  const deleteImageBlock = (stimulusId: string) => {
    if (!selectedSection) return;
    const nextStimuli = { ...document.stimuli };
    delete nextStimuli[stimulusId];
    onDocumentChange({
      ...document,
      sections: {
        ...document.sections,
        [selectedSection.sectionId]: {
          ...selectedSection,
          stimulusIds: selectedSection.stimulusIds.filter((id) => id !== stimulusId),
        },
      },
      stimuli: nextStimuli,
    });
    onPassageEditorAction?.('image-block-deleted', {
      passageNumber: selectedPassageNumber,
      stimulusId,
    });
  };

  const handleImageFileUpload = async (stimulusId: string, file: File | undefined) => {
    if (!file || uploadingImageBlockId) return;
    setUploadingImageBlockId(stimulusId);
    try {
      const { url } = await r2StorageService.uploadImage(file);
      updateImageBlock(
        stimulusId,
        (current) => ({ ...current, content: { ...current.content, mediaUrl: url } }),
        'image-block-uploaded',
      );
      toast.success('Passage image uploaded. Save the draft when ready.');
    } catch {
      toast.error('Could not upload the passage image. Please try again.');
    } finally {
      setUploadingImageBlockId(null);
    }
  };

  const showPassageCollectionTabs = canEditPassageCollection || passageSlots.length > 1;

  return (
    <aside
      id="rv2-passage-sidebar"
      className="rv2-passage-sidebar"
      aria-label="Reading passages"
      data-testid="rv2-passage-sidebar"
      inert={editingLocked ? true : undefined}
    >
      <div className="rv2-sb-top">
        <span className="rv2-sb-eyebrow">
          Passage {selectedPassageNumber} of {passageSlots.length}
        </span>
        <button
          type="button"
          className="rv2-soft-btn is-xs"
          data-testid="rv2-collapse-sidebar-btn"
          aria-label="Hide passage sidebar"
          aria-expanded
          aria-controls="rv2-passage-sidebar"
          title="Collapse passage sidebar"
          onClick={onCollapseSidebar}
        >
          ◧
        </button>
      </div>

      {showPassageCollectionTabs ? (
        <div className="rv2-sb-tabs-bar" role="tablist" aria-label="Passage tabs">
          {passageSlots.map((slot, index) => {
            const active = slot.passageNumber === selectedPassageNumber;
            const canRemove =
              canEditPassageCollection &&
              Boolean(onRemovePassage) &&
              passageSlots.length > 1 &&
              slot.questionGroupCount === 0;
            const canMove = Boolean(onMovePassage) && passageSlots.length > 1;

            return (
              <div
                key={slot.sectionId ?? `passage-${slot.passageNumber}`}
                className="rv2-sb-tab-chip"
                data-active={active ? 'true' : 'false'}
              >
                <button
                  type="button"
                  role="tab"
                  className="rv2-sb-tab-btn"
                  aria-selected={active}
                  data-testid={`rv2-passage-tab-${slot.passageNumber}`}
                  disabled={editingLocked}
                  onClick={() => onSelectPassage(slot.passageNumber)}
                >
                  <span>Passage {slot.passageNumber}</span>
                  <span className="rv2-sb-tab-count">{slot.questionCount}Q</span>
                </button>
                {active && canMove ? (
                  <>
                    <button
                      type="button"
                      className="rv2-sb-tab-ctrl"
                      aria-label={`Move Passage ${slot.passageNumber} left`}
                      title="Move passage left"
                      disabled={editingLocked || index === 0}
                      onClick={() => onMovePassage?.(slot.passageNumber, 'left')}
                    >
                      ←
                    </button>
                    <button
                      type="button"
                      className="rv2-sb-tab-ctrl"
                      aria-label={`Move Passage ${slot.passageNumber} right`}
                      title="Move passage right"
                      disabled={editingLocked || index === passageSlots.length - 1}
                      onClick={() => onMovePassage?.(slot.passageNumber, 'right')}
                    >
                      →
                    </button>
                  </>
                ) : null}
                {active && canRemove ? (
                  <button
                    type="button"
                    className="rv2-sb-tab-ctrl"
                    aria-label={`Remove Passage ${slot.passageNumber}`}
                    title={`Remove empty Passage ${slot.passageNumber}`}
                    disabled={editingLocked}
                    onClick={() => onRemovePassage?.(slot.passageNumber)}
                  >
                    ×
                  </button>
                ) : null}
              </div>
            );
          })}

          {canEditPassageCollection && onAddPassage ? (
            <button
              type="button"
              className="rv2-soft-btn is-xs"
              data-testid="rv2-add-passage-btn"
              disabled={editingLocked}
              onClick={onAddPassage}
            >
              + Add Passage
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="rv2-sb-body">
        {selectedAnchorLabel ? (
          <div className="rv2-studio-banner" role="status" data-testid="rv2-sidebar-linked-block">
            <span>Linked passage block: <strong>{selectedAnchorLabel}</strong></span>
          </div>
        ) : null}
        <label className="rv2-popover-field">
          <span>Passage {selectedPassageNumber} title</span>
          <input
            type="text"
            className="rv2-sb-title-input"
            aria-label="Passage title"
            placeholder={`Passage ${selectedPassageNumber} title`}
            value={selectedPassage?.title ?? ''}
            disabled={editingLocked}
            onChange={(event) =>
              onPassageTitleChange(selectedPassageNumber, event.currentTarget.value)
            }
          />
        </label>

        <ReadingV2PassageEditor
          key={selectedPassage?.stimulusId ?? `passage-${selectedPassageNumber}`}
          value={selectedPassage?.paragraphs ?? []}
          passageNumber={selectedPassageNumber}
          ariaLabel={`Passage ${selectedPassageNumber} text`}
          focusRequestKey={passageFocusRequest}
          reservedAnchorIds={reservedAnchorIds}
          onChange={(paragraphs) => onPassageTextChange(selectedPassageNumber, paragraphs)}
          onAction={(action) =>
            onPassageEditorAction?.(action, {
              passageNumber: selectedPassageNumber,
              stimulusId: selectedPassage?.stimulusId,
            })
          }
        />

        <div className="rv2-sb-images" aria-label="Passage images">
          <div className="rv2-popover-header">
            <span className="rv2-sb-eyebrow">Passage Images ({imageBlocks.length})</span>
            <button
              type="button"
              className="rv2-soft-btn is-xs"
              disabled={editingLocked || !selectedSection}
              onClick={addPassageImageBlock}
            >
              + Add image
            </button>
          </div>

          {imageBlocks.map((block, index) => (
            <div key={block.stimulusId} className="rv2-sb-image-card">
              <div className="rv2-popover-header">
                <strong>Image {index + 1}</strong>
                <button
                  type="button"
                  className="rv2-soft-btn is-xs is-danger"
                  disabled={editingLocked}
                  onClick={() => deleteImageBlock(block.stimulusId)}
                >
                  Remove
                </button>
              </div>
              {block.content.mediaUrl ? (
                <img
                  src={block.content.mediaUrl}
                  alt={block.content.alt || block.title || `Passage ${selectedPassageNumber} image`}
                />
              ) : null}
              <label className="rv2-popover-field">
                <span>Upload image</span>
                <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" disabled={editingLocked || uploadingImageBlockId === block.stimulusId} onChange={(e) => { const file = e.currentTarget.files?.[0]; e.currentTarget.value = ''; void handleImageFileUpload(block.stimulusId, file); }} />
              </label>
              <label className="rv2-popover-field">
                <span>Image URL</span>
                <input type="url" aria-label={`Passage image ${index + 1} URL`} value={block.content.mediaUrl} disabled={editingLocked} onChange={(e) => updateImageBlock(block.stimulusId, (c) => ({ ...c, content: { ...c.content, mediaUrl: e.currentTarget.value } }), 'image-block-url-updated')} />
              </label>
              <label className="rv2-popover-field">
                <span>Image alt text</span>
                <input type="text" aria-label={`Passage image ${index + 1} alt text`} value={block.content.alt ?? ''} disabled={editingLocked} onChange={(e) => updateImageBlock(block.stimulusId, (c) => ({ ...c, content: { ...c.content, alt: e.currentTarget.value } }), 'image-block-alt-updated')} />
              </label>
              <label className="rv2-popover-field">
                <span>Caption</span>
                <input type="text" aria-label={`Passage image ${index + 1} caption`} value={block.content.caption ?? ''} disabled={editingLocked} onChange={(e) => updateImageBlock(block.stimulusId, (c) => ({ ...c, content: { ...c.content, caption: e.currentTarget.value } }), 'image-block-caption-updated')} />
              </label>
            </div>
          ))}
        </div>
      </div>
    </aside>
  );
}
