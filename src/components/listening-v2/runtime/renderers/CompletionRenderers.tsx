import React from 'react';
import type {
  ListeningV2FlowchartCompletionListGroup,
  ListeningV2FlowchartCompletionTextGroup,
  ListeningV2FormCompletionGroup,
  ListeningV2NoteCompletionGroup,
  ListeningV2SentenceCompletionGroup,
  ListeningV2SummaryCompletionListGroup,
  ListeningV2SummaryCompletionTextGroup,
  ListeningV2TableCompletionGroup,
} from '../../../../types/listeningV2.types';
import type { ListeningV2TaskRendererProps } from '../listeningV2Runtime.types';
import {
  HighlightableText,
  InlineTemplateRenderer,
  MobileOptionPreview,
  OptionBankPanel,
} from './InlineTemplateRenderer';
import { useOptionAssignment } from './useOptionAssignment';

export type CompletionTaskGroup =
  | ListeningV2FormCompletionGroup
  | ListeningV2NoteCompletionGroup
  | ListeningV2TableCompletionGroup
  | ListeningV2SentenceCompletionGroup
  | ListeningV2SummaryCompletionTextGroup
  | ListeningV2SummaryCompletionListGroup
  | ListeningV2FlowchartCompletionTextGroup
  | ListeningV2FlowchartCompletionListGroup;

export const CompletionRenderers: React.FC<ListeningV2TaskRendererProps<CompletionTaskGroup>> = ({
  group,
  projection,
  answers,
  onAnswerChange,
  onAnswersBatchChange,
  activeInteractionId,
  onFocusInteraction,
  highlightsByNode,
  isMobile,
  onRequestTapAssign,
  disabled = false,
}) => {
  const optionSet =
    group.taskType === 'summary-completion-list' || group.taskType === 'flowchart-completion-list'
      ? projection.optionSets[group.optionSetId]
      : undefined;

  const allowReuse =
    group.taskType === 'summary-completion-list' || group.taskType === 'flowchart-completion-list'
      ? group.allowReuse
      : true;

  const {
    pickedLabel,
    usedLabels,
    liveAnnouncement,
    assignOption: assignOptionToSlot,
    handleSlotClick,
    handlePickOption,
  } = useOptionAssignment({
    groupInteractionIds: group.interactionIds,
    projection,
    answers,
    allowReuse,
    disabled,
    activeInteractionId,
    onAnswerChange,
    onAnswersBatchChange,
    isMobile,
    onRequestTapAssign,
    optionSet,
  });

  const handleOptionSlotClick = (interactionId: string, triggerEl?: HTMLElement | null) => {
    const numbering = projection.numbering.byInteractionId[interactionId];
    handleSlotClick(
      interactionId,
      `Question ${numbering?.displayRange ?? interactionId}`,
      triggerEl,
    );
  };

  switch (group.taskType) {
    case 'form-completion':
      return (
        <div className="lisv2-form-card">
          <h3 className="lisv2-form-title">
            <HighlightableText
              nodeId={`${group.taskGroupId}-title`}
              text={group.formTitle}
              highlights={highlightsByNode[`${group.taskGroupId}-title`]}
            />
          </h3>
          {group.exampleRow && (
            <div className="lisv2-form-row" data-example-row="true">
              <div className="lisv2-form-label">{group.exampleRow.label}</div>
              <span>
                <em>Example:</em> {group.exampleRow.value}
              </span>
            </div>
          )}
          {group.rows.map((row) => (
            <div key={row.rowId} className="lisv2-form-row">
              <div className="lisv2-form-label">
                <InlineTemplateRenderer
                  nodeIdPrefix={`${group.taskGroupId}-${row.rowId}-label`}
                  template={row.label}
                  mode="text"
                  projection={projection}
                  answers={answers}
                  onAnswerChange={onAnswerChange}
                  activeInteractionId={activeInteractionId}
                  onFocusInteraction={onFocusInteraction}
                  highlightsByNode={highlightsByNode}
                  disabled={disabled}
                />
              </div>
              <div>
                <InlineTemplateRenderer
                  nodeIdPrefix={`${group.taskGroupId}-${row.rowId}`}
                  template={row.template}
                  mode="text"
                  projection={projection}
                  answers={answers}
                  onAnswerChange={onAnswerChange}
                  activeInteractionId={activeInteractionId}
                  onFocusInteraction={onFocusInteraction}
                  highlightsByNode={highlightsByNode}
                  disabled={disabled}
                />
              </div>
            </div>
          ))}
        </div>
      );

    case 'note-completion':
      return (
        <div className="lisv2-note-sheet">
          {group.notesTitle && (
            <h3 className="lisv2-completion-title">
              <HighlightableText
                nodeId={`${group.taskGroupId}-title`}
                text={group.notesTitle}
                highlights={highlightsByNode[`${group.taskGroupId}-title`]}
              />
            </h3>
          )}
          <div className="lisv2-note-blocks">
            {group.blocks.map((block) => {
              const paddingLeft = `${block.indent * 1.25}rem`;
              if (block.kind === 'heading') {
                return (
                  <h4 key={block.blockId} className="lisv2-note-heading" style={{ paddingLeft }}>
                    <HighlightableText
                      nodeId={`${group.taskGroupId}-${block.blockId}`}
                      text={block.template}
                      highlights={highlightsByNode[`${group.taskGroupId}-${block.blockId}`]}
                    />
                  </h4>
                );
              }
              if (block.kind === 'subheading') {
                return (
                  <h5 key={block.blockId} className="lisv2-note-subheading" style={{ paddingLeft }}>
                    <HighlightableText
                      nodeId={`${group.taskGroupId}-${block.blockId}`}
                      text={block.template}
                      highlights={highlightsByNode[`${group.taskGroupId}-${block.blockId}`]}
                    />
                  </h5>
                );
              }
              return (
                <div key={block.blockId} className="lisv2-note-bullet" style={{ paddingLeft }}>
                  <span className="lisv2-note-bullet-marker" aria-hidden="true">
                    {block.indent >= 2 ? '◦' : '•'}
                  </span>
                  <div className="lisv2-note-bullet-body">
                    <InlineTemplateRenderer
                      nodeIdPrefix={`${group.taskGroupId}-${block.blockId}`}
                      template={block.template}
                      mode="text"
                      projection={projection}
                      answers={answers}
                      onAnswerChange={onAnswerChange}
                      activeInteractionId={activeInteractionId}
                      onFocusInteraction={onFocusInteraction}
                      highlightsByNode={highlightsByNode}
                      disabled={disabled}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      );

    case 'table-completion':
      return (
        <div>
          {group.tableTitle && (
            <h3 className="lisv2-completion-title">
              <HighlightableText
                nodeId={`${group.taskGroupId}-title`}
                text={group.tableTitle}
                highlights={highlightsByNode[`${group.taskGroupId}-title`]}
              />
            </h3>
          )}
          <div className="lisv2-scroll-x">
            <table className="lisv2-table">
              <tbody>
                {group.rows.map((row, rIdx) => (
                  <tr key={`row-${rIdx}`}>
                    {row.map((cell) => {
                      const Tag = cell.role === 'header' ? 'th' : 'td';
                      return (
                        <Tag
                          key={cell.cellId}
                          rowSpan={cell.rowSpan > 1 ? cell.rowSpan : undefined}
                          colSpan={cell.colSpan > 1 ? cell.colSpan : undefined}
                        >
                          <InlineTemplateRenderer
                            nodeIdPrefix={`${group.taskGroupId}-${cell.cellId}`}
                            template={cell.template}
                            mode="text"
                            projection={projection}
                            answers={answers}
                            onAnswerChange={onAnswerChange}
                            activeInteractionId={activeInteractionId}
                            onFocusInteraction={onFocusInteraction}
                            highlightsByNode={highlightsByNode}
                            disabled={disabled}
                          />
                        </Tag>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      );

    case 'sentence-completion':
      return (
        <ol style={{ margin: 0, paddingLeft: '1.25rem', display: 'flex', flexDirection: 'column', gap: '0.625rem' }}>
          {group.items.map((item) => {
            const numbering = projection.numbering.byInteractionId[item.interactionId];
            return (
              <li key={item.interactionId} value={numbering?.start}>
                <InlineTemplateRenderer
                  nodeIdPrefix={`${group.taskGroupId}-${item.interactionId}`}
                  template={item.template}
                  mode="text"
                  projection={projection}
                  answers={answers}
                  onAnswerChange={onAnswerChange}
                  activeInteractionId={activeInteractionId}
                  onFocusInteraction={onFocusInteraction}
                  highlightsByNode={highlightsByNode}
                  disabled={disabled}
                />
              </li>
            );
          })}
        </ol>
      );

    case 'summary-completion-text':
      return (
        <div>
          {group.summaryTitle && (
            <h3 className="lisv2-completion-title">
              <HighlightableText
                nodeId={`${group.taskGroupId}-title`}
                text={group.summaryTitle}
                highlights={highlightsByNode[`${group.taskGroupId}-title`]}
              />
            </h3>
          )}
          {group.paragraphs.map((paragraph, pIdx) => (
            <div key={`p-${pIdx}`} className="lisv2-summary-paragraph">
              <InlineTemplateRenderer
                nodeIdPrefix={`${group.taskGroupId}-p${pIdx}`}
                template={paragraph}
                mode="text"
                projection={projection}
                answers={answers}
                onAnswerChange={onAnswerChange}
                activeInteractionId={activeInteractionId}
                onFocusInteraction={onFocusInteraction}
                highlightsByNode={highlightsByNode}
                disabled={disabled}
              />
            </div>
          ))}
        </div>
      );

    case 'summary-completion-list':
      return (
        <div className="lisv2-split">
          <div>
            {group.summaryTitle && (
              <h3 className="lisv2-completion-title">
                <HighlightableText
                  nodeId={`${group.taskGroupId}-title`}
                  text={group.summaryTitle}
                  highlights={highlightsByNode[`${group.taskGroupId}-title`]}
                />
              </h3>
            )}
            {group.paragraphs.map((paragraph, pIdx) => (
              <div key={`p-${pIdx}`} className="lisv2-summary-paragraph">
                <InlineTemplateRenderer
                  nodeIdPrefix={`${group.taskGroupId}-p${pIdx}`}
                  template={paragraph}
                  mode="option-slot"
                  projection={projection}
                  answers={answers}
                  onAnswerChange={onAnswerChange}
                  activeInteractionId={activeInteractionId}
                  onFocusInteraction={onFocusInteraction}
                  highlightsByNode={highlightsByNode}
                  optionSet={optionSet}
                  onSlotClick={handleOptionSlotClick}
                  onSlotDrop={assignOptionToSlot}
                  disabled={disabled}
                />
              </div>
            ))}
          </div>
          {!isMobile && optionSet && (
            <OptionBankPanel
              title={optionSet.title ?? 'Options'}
              optionSet={optionSet}
              allowReuse={group.allowReuse}
              usedLabels={usedLabels}
              pickedLabel={pickedLabel}
              onPickLabel={handlePickOption}
              disabled={disabled}
            />
          )}
          {isMobile && optionSet && (
            <MobileOptionPreview
              title={optionSet.title ?? 'Options'}
              optionSet={optionSet}
              allowReuse={group.allowReuse}
              usedLabels={usedLabels}
            />
          )}
          <div className="lisv2-sr-only" aria-live="polite">
            {liveAnnouncement}
          </div>
        </div>
      );

    case 'flowchart-completion-text':
      return (
        <div>
          {group.flowchartTitle && (
            <h3 className="lisv2-completion-title">
              <HighlightableText
                nodeId={`${group.taskGroupId}-title`}
                text={group.flowchartTitle}
                highlights={highlightsByNode[`${group.taskGroupId}-title`]}
              />
            </h3>
          )}
          <div className="lisv2-flowchart">
            {group.steps.map((step, sIdx) => (
              <React.Fragment key={step.stepId}>
                {sIdx > 0 && (
                  <div className="lisv2-flow-arrow" aria-hidden="true">
                    ↓
                  </div>
                )}
                <div className="lisv2-flow-step" data-context-only={String(step.isContextOnly)}>
                  <InlineTemplateRenderer
                    nodeIdPrefix={`${group.taskGroupId}-${step.stepId}`}
                    template={step.template}
                    mode="text"
                    projection={projection}
                    answers={answers}
                    onAnswerChange={onAnswerChange}
                    activeInteractionId={activeInteractionId}
                    onFocusInteraction={onFocusInteraction}
                    highlightsByNode={highlightsByNode}
                    disabled={disabled}
                  />
                </div>
              </React.Fragment>
            ))}
          </div>
        </div>
      );

    case 'flowchart-completion-list':
      return (
        <div className="lisv2-split">
          <div>
            {group.flowchartTitle && (
              <h3 className="lisv2-completion-title">
                <HighlightableText
                  nodeId={`${group.taskGroupId}-title`}
                  text={group.flowchartTitle}
                  highlights={highlightsByNode[`${group.taskGroupId}-title`]}
                />
              </h3>
            )}
            <div className="lisv2-flowchart">
              {group.steps.map((step, sIdx) => (
                <React.Fragment key={step.stepId}>
                  {sIdx > 0 && (
                    <div className="lisv2-flow-arrow" aria-hidden="true">
                      ↓
                    </div>
                  )}
                  <div className="lisv2-flow-step" data-context-only={String(step.isContextOnly)}>
                    <InlineTemplateRenderer
                      nodeIdPrefix={`${group.taskGroupId}-${step.stepId}`}
                      template={step.template}
                      mode="option-slot"
                      projection={projection}
                      answers={answers}
                      onAnswerChange={onAnswerChange}
                      activeInteractionId={activeInteractionId}
                      onFocusInteraction={onFocusInteraction}
                      highlightsByNode={highlightsByNode}
                      optionSet={optionSet}
                      onSlotClick={handleOptionSlotClick}
                      onSlotDrop={assignOptionToSlot}
                      disabled={disabled}
                    />
                  </div>
                </React.Fragment>
              ))}
            </div>
          </div>
          {!isMobile && optionSet && (
            <OptionBankPanel
              title={optionSet.title ?? 'Options'}
              optionSet={optionSet}
              allowReuse={group.allowReuse}
              usedLabels={usedLabels}
              pickedLabel={pickedLabel}
              onPickLabel={handlePickOption}
              disabled={disabled}
            />
          )}
          {isMobile && optionSet && (
            <MobileOptionPreview
              title={optionSet.title ?? 'Options'}
              optionSet={optionSet}
              allowReuse={group.allowReuse}
              usedLabels={usedLabels}
            />
          )}
          <div className="lisv2-sr-only" aria-live="polite">
            {liveAnnouncement}
          </div>
        </div>
      );
  }
};
