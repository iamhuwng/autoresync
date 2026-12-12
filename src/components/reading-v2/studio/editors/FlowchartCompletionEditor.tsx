import { useState } from 'react';
import type { ReadingV2Anchor } from '../../../../types/readingV2.types';
import { ReadingV2TextAnswerKeyEditor } from './ReadingV2TextAnswerKeyEditor';
import type { ReadingV2TaskEditorProps } from './readingV2EditorHelpers';
import {
  addStructuredInteractionToDocument,
  clearFlowchartStepBlankInDocument,
  createUniqueStructuredAnchorId,
  findInteractionByAnchor,
  findWordLimitExceededAnswers,
  getFlowchartStimulus,
  removeUnlinkedStructuredAnchor,
  reorderFlowchartStepsInDocument,
  replaceStimulus,
  updateInteractionPromptForAnchor,
  type FlowchartStimulus,
} from './structuredEditorHelpers';
import './readingV2Editors.css';
import './readingV2FlowDiagramEditors.css';

export function FlowchartCompletionEditor({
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
  const stimulus = getFlowchartStimulus(document, taskGroup);
  const [pendingDeleteStepId, setPendingDeleteStepId] = useState<string | null>(null);
  const wordLimit = taskGroup.answerRule.wordLimit ?? 2;

  if (!stimulus) {
    return (
      <section className="rv2-studio-banner" data-tone="warn" role="status">
        <span>This Flowchart Completion group needs a flowchart shell before editing can continue.</span>
      </section>
    );
  }

  const commitStimulus = (nextStimulus: FlowchartStimulus) => {
    if (editingLocked) return;
    onDocumentChange(replaceStimulus(document, nextStimulus));
  };

  const updateStepText = (stepId: string, anchorId: string | undefined, text: string) => {
    if (editingLocked) return;
    const nextStimulus: FlowchartStimulus = {
      ...stimulus,
      content: {
        ...stimulus.content,
        steps: stimulus.content.steps.map((step) => (step.stepId === stepId ? { ...step, text } : step)),
      },
    };
    onDocumentChange(updateInteractionPromptForAnchor(replaceStimulus(document, nextStimulus), taskGroup, anchorId, text));
  };

  const markStepAsBlank = (stepId: string, stepIndex: number) => {
    if (editingLocked) return;
    const step = stimulus.content.steps.find((candidate) => candidate.stepId === stepId);
    if (!step) return;
    const anchorId = step.anchorId ?? createUniqueStructuredAnchorId(document, taskGroup, `flow-step-${stepIndex + 1}`);
    const anchor: ReadingV2Anchor = document.anchors[anchorId] ?? {
      anchorId,
      stimulusId: stimulus.stimulusId,
      kind: 'flow-step',
      label: `Flowchart step ${stepIndex + 1}`,
    };
    const nextStimulus: FlowchartStimulus = {
      ...stimulus,
      anchorIds: stimulus.anchorIds.includes(anchorId) ? stimulus.anchorIds : [...stimulus.anchorIds, anchorId],
      content: {
        ...stimulus.content,
        steps: stimulus.content.steps.map((current) =>
          current.stepId === stepId ? { ...current, anchorId } : current,
        ),
      },
    };
    onDocumentChange(
      addStructuredInteractionToDocument({
        document: replaceStimulus(document, nextStimulus),
        taskGroup,
        stimulus: nextStimulus,
        anchor,
        promptText: step.text.trim() || `Flowchart step ${stepIndex + 1}`,
      }),
    );
  };

  const clearStepBlank = (stepId: string) => {
    if (editingLocked) return;
    onDocumentChange(clearFlowchartStepBlankInDocument(document, taskGroup, stimulus, stepId));
  };

  const addStep = () => {
    if (editingLocked) return;
    const nextIndex = stimulus.content.steps.length + 1;
    let stepId = `${taskGroup.taskGroupId}-flow-step-${nextIndex}`;
    let suffix = 2;
    while (stimulus.content.steps.some((s) => s.stepId === stepId)) {
      stepId = `${taskGroup.taskGroupId}-flow-step-${nextIndex}-${suffix}`;
      suffix += 1;
    }
    const steps = stimulus.content.steps.map((step, index) =>
      index === stimulus.content.steps.length - 1
        ? { ...step, nextStepIds: [...new Set([...(step.nextStepIds ?? []), stepId])] }
        : step,
    );
    commitStimulus({
      ...stimulus,
      content: { ...stimulus.content, steps: [...steps, { stepId, text: `Step ${nextIndex}` }] },
    });
  };

  const moveStep = (fromIndex: number, toIndex: number) => {
    if (editingLocked) return;
    onDocumentChange(reorderFlowchartStepsInDocument(document, taskGroup, stimulus, fromIndex, toIndex));
  };

  const removeStep = (stepId: string) => {
    if (editingLocked) return;
    const step = stimulus.content.steps.find((candidate) => candidate.stepId === stepId);
    const linkedInteraction = findInteractionByAnchor(interactions, step?.anchorId);
    if (linkedInteraction) {
      onInteractionRemove(linkedInteraction.interactionId, taskGroup);
      return;
    }
    const nextStimulus: FlowchartStimulus = {
      ...stimulus,
      content: {
        ...stimulus.content,
        steps: stimulus.content.steps
          .filter((current) => current.stepId !== stepId)
          .map((current) => ({
            ...current,
            nextStepIds: current.nextStepIds?.filter((nextId) => nextId !== stepId),
          })),
      },
    };
    onDocumentChange(
      removeUnlinkedStructuredAnchor(replaceStimulus(document, nextStimulus), taskGroup, nextStimulus, step?.anchorId),
    );
  };

  return (
    <section className="rv2-ed-root rv2-flow-editor" aria-label="Flowchart Completion dedicated editor">
      <div className="rv2-ed-card">
        <label className="rv2-ed-field">
          Title
          <input
            aria-label="Flowchart title"
            disabled={editingLocked}
            placeholder="e.g. Water Filtration Process"
            value={stimulus.title ?? ''}
            onChange={(event) => commitStimulus({ ...stimulus, title: event.currentTarget.value })}
          />
        </label>

        <section className="rv2-flow-stack" aria-label="Flowchart steps">
          {stimulus.content.steps.map((step, stepIndex) => {
            const interaction = findInteractionByAnchor(interactions, step.anchorId);
            const questionNumber = interaction
              ? numberByInteractionId.get(interaction.interactionId) ?? stepIndex + 1
              : undefined;
            const answerComplete = interaction
              ? (interaction.scoringRule.acceptableAnswers ?? []).some((answer) => answer.trim().length > 0)
              : true;
            const linkedSelected =
              selectedQuestionLink?.anchorId === step.anchorId
              || selectedQuestionLink?.interactionId === interaction?.interactionId;

            return (
              <div className="rv2-flow-step-wrap" key={step.stepId}>
                <section
                  className="rv2-flow-step"
                  data-blank={interaction ? 'true' : 'false'}
                  data-linked-selected={linkedSelected ? 'true' : 'false'}
                  data-needs-attention={!answerComplete ? 'true' : 'false'}
                  aria-label={`Flowchart step ${stepIndex + 1}`}
                >
                  <div className="rv2-flow-step-head">
                    <div className="rv2-flow-step-meta">
                      <span className="rv2-ed-option-badge">Step {stepIndex + 1}</span>
                      {interaction ? <span className="rv2-ed-badge">[{questionNumber}]</span> : null}
                    </div>
                    <div className="rv2-ed-toolbar">
                      <button
                        className="rv2-soft-btn is-xs"
                        type="button"
                        disabled={editingLocked || stepIndex === 0}
                        aria-label={`Move flowchart step ${stepIndex + 1} up`}
                        onClick={() => moveStep(stepIndex, stepIndex - 1)}
                      >
                        Up
                      </button>
                      <button
                        className="rv2-soft-btn is-xs"
                        type="button"
                        disabled={editingLocked || stepIndex === stimulus.content.steps.length - 1}
                        aria-label={`Move flowchart step ${stepIndex + 1} down`}
                        onClick={() => moveStep(stepIndex, stepIndex + 1)}
                      >
                        Down
                      </button>
                      {!interaction ? (
                        <button
                          className="rv2-soft-btn is-xs is-outlined"
                          type="button"
                          disabled={editingLocked}
                          onClick={() => {
                            markStepAsBlank(step.stepId, stepIndex);
                            onQuestionLinkRepair?.('flow-step-linked-question-created', {
                              taskGroupId: taskGroup.taskGroupId,
                              stepId: step.stepId,
                              stepNumber: stepIndex + 1,
                            });
                          }}
                        >
                          Mark as Blank
                        </button>
                      ) : (
                        <>
                          <button
                            className="rv2-soft-btn is-xs"
                            type="button"
                            onClick={() =>
                              onQuestionLinkNavigation?.({
                                anchorId: step.anchorId,
                                interactionId: interaction.interactionId,
                                taskGroupId: taskGroup.taskGroupId,
                                source: 'block',
                              })
                            }
                          >
                            Reveal question
                          </button>
                          <button
                            className="rv2-soft-btn is-xs is-outlined"
                            type="button"
                            disabled={editingLocked}
                            onClick={() => clearStepBlank(step.stepId)}
                          >
                            Clear blank
                          </button>
                        </>
                      )}
                      <button
                        className="rv2-soft-btn is-xs is-danger"
                        type="button"
                        disabled={editingLocked}
                        onClick={() => setPendingDeleteStepId(step.stepId)}
                      >
                        Remove Step
                      </button>
                    </div>
                  </div>

                  <div className="rv2-ed-field">
                    <input
                      aria-label={`Flowchart step ${stepIndex + 1} text`}
                      disabled={editingLocked}
                      value={step.text}
                      onChange={(event) => updateStepText(step.stepId, step.anchorId, event.currentTarget.value)}
                    />
                  </div>
                </section>

                {pendingDeleteStepId === step.stepId && !editingLocked ? (
                  <section className="rv2-ed-confirm" role="alert">
                    <span>Remove flowchart step {stepIndex + 1}? Linked answer blanks will be removed too.</span>
                    <div className="rv2-ed-toolbar">
                      <button
                        className="rv2-soft-btn is-xs is-outlined"
                        type="button"
                        disabled={editingLocked}
                        onClick={() => setPendingDeleteStepId(null)}
                      >
                        Keep step
                      </button>
                      <button
                        className="rv2-soft-btn is-xs is-danger"
                        type="button"
                        disabled={editingLocked}
                        onClick={() => {
                          if (editingLocked) return;
                          setPendingDeleteStepId(null);
                          removeStep(step.stepId);
                        }}
                      >
                        Remove step
                      </button>
                    </div>
                  </section>
                ) : null}

                {stepIndex < stimulus.content.steps.length - 1 ? (
                  <div className="rv2-flow-arrow" aria-hidden="true">↓</div>
                ) : null}
              </div>
            );
          })}

          <div>
            <button className="rv2-soft-btn is-xs is-outlined" type="button" disabled={editingLocked} onClick={addStep}>
              Add Step
            </button>
          </div>
        </section>
      </div>

      <section className="rv2-ed-card" aria-label="Flowchart answer key">
        <div className="rv2-ed-section-head">
          <h4>Answer Key</h4>
          <span className="rv2-sheet-meta">Max {wordLimit} {wordLimit === 1 ? 'word' : 'words'}</span>
        </div>
        {interactions.map((interaction, index) => {
          const questionNumber = numberByInteractionId.get(interaction.interactionId) ?? index + 1;
          const answers = interaction.scoringRule.acceptableAnswers ?? [];
          const overLimit = findWordLimitExceededAnswers(answers, wordLimit, taskGroup);

          return (
            <div
              className="rv2-flow-answer-row"
              data-linked-selected={selectedQuestionLink?.interactionId === interaction.interactionId ? 'true' : 'false'}
              key={interaction.interactionId}
            >
              <span className="rv2-ed-option-badge">{questionNumber}</span>
              <div className="rv2-ed-field">
                <ReadingV2TextAnswerKeyEditor
                  document={document}
                  taskGroup={taskGroup}
                  interaction={interaction}
                  questionNumber={questionNumber}
                  ariaLabel={`Flowchart answer for Question ${questionNumber}`}
                  wordLimit={wordLimit}
                  variant="compact"
                  disabled={editingLocked}
                  wordLimitExceededMessage={
                    overLimit.length > 0
                      ? `Exceeds ${wordLimit}-word limit: ${overLimit.join(', ')}`
                      : undefined
                  }
                  onInteractionChange={onInteractionChange}
                  onDocumentChange={onDocumentChange}
                />
              </div>
            </div>
          );
        })}
      </section>
    </section>
  );
}
