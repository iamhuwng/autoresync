import { useEffect, useRef, useState } from 'react';
import r2StorageService from '../../../../services/r2Storage';
import type { ReadingV2Anchor } from '../../../../types/readingV2.types';
import { toast } from '../../../modern/ToastNotification';
import { clampHotspotPercent, VisualHotspotStage } from '../../../shared/VisualHotspotStage';
import { DiagramLabelingItemRow } from './DiagramLabelingItemRow';
import { setInteractionAnswerKey, type ReadingV2TaskEditorProps } from './readingV2EditorHelpers';
import {
  addStructuredInteractionToDocument,
  computeNextHotspotPosition,
  createUniqueStructuredAnchorId,
  findInteractionByAnchor,
  getDiagramStimulus,
  removeUnlinkedStructuredAnchor,
  replaceStimulus,
  type DiagramStimulus,
} from './structuredEditorHelpers';
import './readingV2Editors.css';
import './readingV2FlowDiagramEditors.css';

export function DiagramLabelingEditor({
  document,
  taskGroup,
  interactions,
  numberByInteractionId,
  selectedQuestionLink,
  editingLocked = false,
  onDocumentChange,
  onInteractionChange,
  onInteractionRemove,
  onQuestionLinkNavigation,
  onQuestionLinkRepair,
}: ReadingV2TaskEditorProps) {
  const stimulus = getDiagramStimulus(document, taskGroup);
  const [imageSourceMode, setImageSourceMode] = useState<'url' | 'upload'>(() =>
    stimulus?.content.imageUrl?.startsWith('data:') ? 'upload' : 'url',
  );
  const [uploadingImage, setUploadingImage] = useState(false);
  const [activeAnchorId, setActiveAnchorId] = useState<string>(stimulus?.content.hotspots[0]?.anchorId ?? '');
  const stageRef = useRef<HTMLDivElement | null>(null);
  const documentRef = useRef(document);
  documentRef.current = document;
  const editingLockedRef = useRef(editingLocked);
  editingLockedRef.current = editingLocked;
  const uploadSeqRef = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const wordLimit = taskGroup.answerRule.wordLimit ?? 2;

  if (!stimulus) {
    return (
      <section className="rv2-studio-banner" data-tone="warn" role="status">
        <span>This Diagram Labelling group needs a diagram shell before editing can continue.</span>
      </section>
    );
  }

  const effectiveActiveAnchorId = stimulus.content.hotspots.some((h) => h.anchorId === activeAnchorId)
    ? activeAnchorId
    : (stimulus.content.hotspots[0]?.anchorId ?? '');

  const commitStimulus = (nextStimulus: DiagramStimulus) => {
    onDocumentChange(replaceStimulus(document, nextStimulus));
  };

  const updateHotspotPosition = (anchorId: string, xPercent: number, yPercent: number, announce = false) => {
    if (editingLocked) return;
    const nx = clampHotspotPercent(xPercent);
    const ny = clampHotspotPercent(yPercent);
    commitStimulus({
      ...stimulus,
      content: {
        ...stimulus.content,
        hotspots: stimulus.content.hotspots.map((hotspot) =>
          hotspot.anchorId === anchorId ? { ...hotspot, xPercent: nx, yPercent: ny } : hotspot,
        ),
      },
    });
    if (announce) {
      const interaction = findInteractionByAnchor(interactions, anchorId);
      const qNum = interaction ? numberByInteractionId.get(interaction.interactionId) : undefined;
      toast.info(`Placed Q${qNum ?? '?'} pin at (${nx}%, ${ny}%)`);
    }
  };

  const addLabel = () => {
    if (editingLocked) return;
    const nextIndex = stimulus.content.hotspots.length + 1;
    const anchorId = createUniqueStructuredAnchorId(document, taskGroup, `diagram-hotspot-${nextIndex}`);
    const pos = computeNextHotspotPosition(stimulus.content.hotspots);
    const anchor: ReadingV2Anchor = {
      anchorId,
      stimulusId: stimulus.stimulusId,
      kind: 'diagram-hotspot',
      label: `Diagram answer ${nextIndex}`,
    };
    const nextStimulus: DiagramStimulus = {
      ...stimulus,
      anchorIds: [...stimulus.anchorIds, anchorId],
      content: {
        ...stimulus.content,
        hotspots: [
          ...stimulus.content.hotspots,
          { anchorId, label: `Question ${nextIndex}`, xPercent: pos.xPercent, yPercent: pos.yPercent },
        ],
      },
    };
    onDocumentChange(
      addStructuredInteractionToDocument({
        document: replaceStimulus(document, nextStimulus),
        taskGroup,
        stimulus: nextStimulus,
        anchor,
        promptText: `Question ${nextIndex}`,
      }),
    );
    setActiveAnchorId(anchorId);
  };

  const removeLabel = (anchorId: string) => {
    if (editingLocked) return;
    const linkedInteraction = findInteractionByAnchor(interactions, anchorId);
    if (linkedInteraction) {
      onInteractionRemove(linkedInteraction.interactionId, taskGroup);
      return;
    }
    const nextStimulus: DiagramStimulus = {
      ...stimulus,
      content: {
        ...stimulus.content,
        hotspots: stimulus.content.hotspots.filter((h) => h.anchorId !== anchorId),
      },
    };
    onDocumentChange(
      removeUnlinkedStructuredAnchor(replaceStimulus(document, nextStimulus), taskGroup, nextStimulus, anchorId),
    );
  };

  const handleDiagramFile = async (file: File | undefined) => {
    if (!file || uploadingImage || editingLocked) return;
    const uploadSeq = ++uploadSeqRef.current;
    const uploadDocumentId = document.documentId;
    const uploadTaskGroupId = taskGroup.taskGroupId;
    const uploadStimulusId = stimulus.stimulusId;
    setUploadingImage(true);
    try {
      const { url } = await r2StorageService.uploadImage(file);
      if (!mountedRef.current || editingLockedRef.current || uploadSeqRef.current !== uploadSeq) return;
      const currentDoc = documentRef.current;
      if (currentDoc.documentId !== uploadDocumentId) return;
      const latestTaskGroup = currentDoc.taskGroups[uploadTaskGroupId];
      const currentStimulus = latestTaskGroup ? getDiagramStimulus(currentDoc, latestTaskGroup) : undefined;
      if (currentStimulus && currentStimulus.stimulusId === uploadStimulusId) {
        onDocumentChange(
          replaceStimulus(currentDoc, {
            ...currentStimulus,
            content: { ...currentStimulus.content, imageUrl: url },
          }),
        );
        toast.success('Diagram image uploaded. Save the draft when ready.');
      }
    } catch {
      if (mountedRef.current && uploadSeqRef.current === uploadSeq) {
        toast.error('Could not upload the diagram image. Please try again.');
      }
    } finally {
      if (mountedRef.current && uploadSeqRef.current === uploadSeq) {
        setUploadingImage(false);
      }
    }
  };

  const imagePresent = Boolean(stimulus.content.imageUrl?.trim());
  const stagePins = stimulus.content.hotspots.map((hotspot, idx) => {
    const interaction = findInteractionByAnchor(interactions, hotspot.anchorId);
    const qNum = interaction ? numberByInteractionId.get(interaction.interactionId) ?? idx + 1 : idx + 1;
    return {
      id: hotspot.anchorId,
      label: `Q${qNum}`,
      x: clampHotspotPercent(hotspot.xPercent),
      y: clampHotspotPercent(hotspot.yPercent),
    };
  });
  const activePin = stagePins.find((p) => p.id === effectiveActiveAnchorId);

  return (
    <section className="rv2-ed-root rv2-diagram-editor" aria-label="Diagram Labelling dedicated editor">
      <div className="rv2-ed-card">
        <label className="rv2-ed-field">
          Diagram title
          <input
            aria-label="Diagram title"
            disabled={editingLocked}
            value={stimulus.title ?? ''}
            onChange={(event) => commitStimulus({ ...stimulus, title: event.currentTarget.value })}
          />
        </label>

        <section className="rv2-diagram-source" aria-label="Diagram image source">
          <div className="rv2-ed-section-head">
            <h4>Diagram image</h4>
            <div className="rv2-ed-seg-group" role="group" aria-label="Choose diagram image source">
              <button
                type="button"
                className="rv2-ed-seg-btn"
                aria-pressed={imageSourceMode === 'url'}
                data-selected={imageSourceMode === 'url' ? 'true' : 'false'}
                disabled={editingLocked}
                onClick={() => {
                  uploadSeqRef.current += 1;
                  setUploadingImage(false);
                  setImageSourceMode('url');
                }}
              >
                Use URL
              </button>
              <button
                type="button"
                className="rv2-ed-seg-btn"
                aria-pressed={imageSourceMode === 'upload'}
                data-selected={imageSourceMode === 'upload' ? 'true' : 'false'}
                disabled={editingLocked}
                onClick={() => setImageSourceMode('upload')}
              >
                Upload file
              </button>
            </div>
          </div>

          {imageSourceMode === 'url' ? (
            <label key="diagram-image-url-source" className="rv2-ed-field">
              Diagram image URL
              <input
                aria-label="Diagram image URL"
                placeholder="https://..."
                disabled={editingLocked}
                value={stimulus.content.imageUrl ?? ''}
                onChange={(event) => {
                  uploadSeqRef.current += 1;
                  setUploadingImage(false);
                  commitStimulus({ ...stimulus, content: { ...stimulus.content, imageUrl: event.currentTarget.value } });
                }}
              />
            </label>
          ) : (
            <label key="diagram-image-upload-source" className="rv2-ed-field">
              Diagram image file
              <input
                aria-label="Diagram image file"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                disabled={editingLocked || uploadingImage}
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = '';
                  void handleDiagramFile(file);
                }}
              />
              <span className="rv2-sheet-meta">
                {uploadingImage ? 'Uploading image…' : 'PNG, JPG, or WebP stored with this draft.'}
              </span>
            </label>
          )}
        </section>

        {!imagePresent ? (
          <section className="rv2-ed-confirm" role="alert">
            Image required for diagram labelling question type.
          </section>
        ) : null}

        <section className="rv2-diagram-canvas-wrap" aria-label="Diagram image preview">
          {imagePresent ? (
            <>
              <p className="rv2-sheet-meta">
                Click the image or drag pins to position {activePin ? activePin.label : 'pins'}. Arrow keys nudge by 1% (Shift+Arrow 5%).
              </p>
              <VisualHotspotStage
                imageUrl={stimulus.content.imageUrl!}
                imageAlt={stimulus.title?.trim() || 'Diagram for labelling'}
                pins={stagePins}
                activePinId={effectiveActiveAnchorId}
                interactive
                disabled={editingLocked}
                stageRef={stageRef}
                testId={`rv2-diagram-stage-${taskGroup.taskGroupId}`}
                ariaLabel={`Diagram hotspot stage for ${activePin?.label ?? 'pins'}. Click image or drag pins to position.`}
                onSelectPin={setActiveAnchorId}
                onMovePin={updateHotspotPosition}
              />
            </>
          ) : (
            <div className="rv2-diagram-empty" aria-hidden="true">
              <span>Upload or paste an image URL to position diagram pins.</span>
            </div>
          )}
        </section>
      </div>

      <section className="rv2-ed-card" aria-label="Diagram answer key">
        <div className="rv2-ed-section-head">
          <h4>Answer Key</h4>
          <button className="rv2-soft-btn is-xs is-outlined" type="button" disabled={editingLocked} onClick={addLabel}>
            Add answer field
          </button>
        </div>

        {stimulus.content.hotspots.map((hotspot, hotspotIndex) => {
          const interaction = findInteractionByAnchor(interactions, hotspot.anchorId);
          const questionNumber = interaction
            ? numberByInteractionId.get(interaction.interactionId) ?? hotspotIndex + 1
            : hotspotIndex + 1;
          const linkedSelected =
            selectedQuestionLink?.anchorId === hotspot.anchorId
            || selectedQuestionLink?.interactionId === interaction?.interactionId;

          return (
            <DiagramLabelingItemRow
              key={hotspot.anchorId}
              anchorId={hotspot.anchorId}
              taskGroup={taskGroup}
              xPercent={hotspot.xPercent}
              yPercent={hotspot.yPercent}
              questionNumber={questionNumber}
              interaction={interaction}
              wordLimit={wordLimit}
              isActivePin={effectiveActiveAnchorId === hotspot.anchorId}
              linkedSelected={linkedSelected}
              editingLocked={editingLocked}
              onMoveCoords={(x, y) => updateHotspotPosition(hotspot.anchorId, x, y)}
              onArmPin={() => {
                setActiveAnchorId(hotspot.anchorId);
                stageRef.current?.focus();
              }}
              onReveal={() => {
                if (!interaction) return;
                onQuestionLinkNavigation?.({
                  anchorId: hotspot.anchorId,
                  interactionId: interaction.interactionId,
                  taskGroupId: taskGroup.taskGroupId,
                  source: 'block',
                });
              }}
              onDelete={() => removeLabel(hotspot.anchorId)}
              onChangeAnswers={(nextAnswers) => {
                if (interaction) onInteractionChange(setInteractionAnswerKey(interaction, nextAnswers));
              }}
              onCreateAnswerKey={() => {
                const anchor: ReadingV2Anchor = document.anchors[hotspot.anchorId] ?? {
                  anchorId: hotspot.anchorId,
                  stimulusId: stimulus.stimulusId,
                  kind: 'diagram-hotspot',
                  label: `Diagram answer ${questionNumber}`,
                };
                onDocumentChange(
                  addStructuredInteractionToDocument({
                    document,
                    taskGroup,
                    stimulus,
                    anchor,
                    promptText: `Question ${questionNumber}`,
                  }),
                );
                onQuestionLinkRepair?.('diagram-target-linked-question-created', {
                  anchorId: hotspot.anchorId,
                  taskGroupId: taskGroup.taskGroupId,
                });
                onQuestionLinkNavigation?.({
                  anchorId: hotspot.anchorId,
                  taskGroupId: taskGroup.taskGroupId,
                  source: 'repair',
                });
              }}
            />
          );
        })}
      </section>
    </section>
  );
}
