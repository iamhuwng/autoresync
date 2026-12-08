import type { CSSProperties, KeyboardEvent, MouseEvent, ReactNode, SyntheticEvent } from 'react';
import type {
  ReadingV2ProjectedInteraction,
  ReadingV2ProjectedStimulus,
} from '../../../../services/reading-v2/readingV2Projection.service';
import { ReadingV2FormattedText } from '../../shared/ReadingV2FormattedText';
import type { ReadingV2InlineHeadingSlotDescriptor } from '../hooks/useReadingV2InlineHeadings';
import type {
  PassageHighlight,
  ReadingV2ProjectedSection,
} from '../readingV2Runtime.types';
import {
  getParagraphDisplayLabel,
  getPassageLabel,
} from '../readingV2RuntimeHelpers';
import { ReadingV2InlineHeadingSlot } from './ReadingV2InlineHeadingSlot';

export interface StimulusViewProps {
  readonly stimulus?: ReadingV2ProjectedStimulus;
  readonly fontSize: number;
  readonly lineHeight: number;
  readonly highlights: readonly PassageHighlight[];
  readonly activeAnchorId?: string | null;
  readonly anchorQuestionNumbers: ReadonlyMap<string, number>;
  readonly onSelectionCapture?: (event: SyntheticEvent<HTMLElement>) => void;
  readonly onMarkClick?: (event: MouseEvent<HTMLElement>) => void;
  readonly onMarkKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
  readonly inlineHeadingSlotsByAnchorId?: ReadonlyMap<string, ReadingV2InlineHeadingSlotDescriptor>;
  readonly isMobile?: boolean;
  readonly registerQuestionAnchor?: (interaction: ReadingV2ProjectedInteraction, element: HTMLElement | null) => void;
  readonly inlineHeadingsLiveAnnouncement?: string;
}

export function StimulusView({
  stimulus,
  fontSize,
  lineHeight,
  highlights,
  activeAnchorId,
  anchorQuestionNumbers,
  onSelectionCapture,
  onMarkClick,
  onMarkKeyDown,
  inlineHeadingSlotsByAnchorId,
  isMobile = false,
  registerQuestionAnchor,
  inlineHeadingsLiveAnnouncement,
}: StimulusViewProps) {
  const handlePassageSelection = (event: SyntheticEvent<HTMLElement>) => {
    onSelectionCapture?.(event);
  };

  if (!stimulus) {
    return <p>No stimulus linked to this task group.</p>;
  }

  if (stimulus.content.kind === 'passage-content') {
    return (
      <article
        className="reading-v2-runtime__passage"
        aria-label="Reading passage"
        data-reading-v2-passage-surface="true"
        data-allow-select="true"
        onMouseUp={handlePassageSelection}
        onTouchEnd={handlePassageSelection}
        onClick={onMarkClick}
        onKeyDown={onMarkKeyDown}
        style={{
          '--reading-v2-passage-font-size': `${fontSize}px`,
          '--reading-v2-passage-line-height': String(lineHeight),
        } as CSSProperties}
      >
        <h2 className="reading-v2-runtime__passage-title">{stimulus.title ?? 'Passage'}</h2>
        {(() => {
          const blocks: ReactNode[] = [];
          const paragraphs = stimulus.content.paragraphs;
          for (let index = 0; index < paragraphs.length; index += 1) {
            const paragraph = paragraphs[index];
            const key = paragraph.anchorId ?? paragraph.itemId ?? `${stimulus.stimulusId}-${index}`;
            const paragraphAnchorIdFor = (entry: typeof paragraph): string =>
              entry.anchorId ?? entry.itemId ?? `${stimulus.stimulusId}-paragraph-${paragraphs.indexOf(entry)}`;
            const content = (entry: typeof paragraph) => {
              const displayLabel = getParagraphDisplayLabel(entry.label);
              const paragraphAnchorId = paragraphAnchorIdFor(entry);
              return (
                <>
                  {displayLabel ? <strong className="reading-v2-runtime__passage-label">{displayLabel} </strong> : null}
                  <span
                    data-reading-v2-text-anchor={paragraphAnchorId}
                    data-highlight-node-id={paragraphAnchorId}
                  >
                    <ReadingV2FormattedText
                      text={entry.text}
                      highlights={highlights.filter((highlight) =>
                        (highlight.nodeId ?? highlight.paragraphAnchorId) === paragraphAnchorId)}
                      preserveLineBreaks
                    />
                  </span>
                </>
              );
            };
            if (paragraph.blockKind === 'list-item') {
              const listKind = paragraph.listKind ?? 'bullet';
              const items: ReactNode[] = [];
              while (index < paragraphs.length && paragraphs[index].blockKind === 'list-item'
                && (paragraphs[index].listKind ?? 'bullet') === listKind) {
                const item = paragraphs[index];
                const itemAnchorId = paragraphAnchorIdFor(item);
                const itemInlineSlot = inlineHeadingSlotsByAnchorId?.get(itemAnchorId);
                items.push(
                  <li key={item.itemId ?? item.anchorId ?? index}>
                    {itemInlineSlot ? (
                      <ReadingV2InlineHeadingSlot
                        slot={itemInlineSlot}
                        isMobile={isMobile}
                        registerQuestionAnchor={registerQuestionAnchor}
                      />
                    ) : null}
                    {content(item)}
                  </li>,
                );
                index += 1;
              }
              index -= 1;
              const List = listKind === 'ordered' ? 'ol' : 'ul';
              blocks.push(<List key={key}>{items}</List>);
            } else {
              const paragraphAnchorId = paragraphAnchorIdFor(paragraph);
              const inlineSlot = inlineHeadingSlotsByAnchorId?.get(paragraphAnchorId);
              if (inlineSlot) {
                blocks.push(
                  <ReadingV2InlineHeadingSlot
                    key={`inline-heading-${inlineSlot.interaction.interactionId}`}
                    slot={inlineSlot}
                    isMobile={isMobile}
                    registerQuestionAnchor={registerQuestionAnchor}
                  />,
                );
              }
              if (paragraph.blockKind === 'heading') {
                const Heading = paragraph.headingLevel === 1 ? 'h1' : paragraph.headingLevel === 3 ? 'h3' : 'h2';
                blocks.push(<Heading key={key}>{content(paragraph)}</Heading>);
              } else {
                blocks.push(<p key={key}>{content(paragraph)}</p>);
              }
            }
          }
          return blocks;
        })()}
        {inlineHeadingSlotsByAnchorId && inlineHeadingSlotsByAnchorId.size > 0 ? (
          <div className="reading-v2-runtime__sr-only" aria-live="polite">
            {inlineHeadingsLiveAnnouncement ?? ''}
          </div>
        ) : null}
      </article>
    );
  }

  if (stimulus.content.kind === 'table-content') {
    return (
      <section className="reading-v2-runtime__structured-overview" aria-label="Structured table overview" data-kind="table">
        <h2>{stimulus.title ?? 'Table'}</h2>
        <div className="reading-v2-runtime__table-scroll">
          <table>
            <tbody>
              {stimulus.content.rows.map((row, rowIndex) => (
                <tr key={`${stimulus.stimulusId}-row-${rowIndex}`}>
                  {row.map((cell, cellIndex) => (
                    <td
                      data-active={
                        (cell.anchorIds && activeAnchorId ? cell.anchorIds.some((anchorId) => anchorId === activeAnchorId) : false)
                        || (cell.anchorId && activeAnchorId === cell.anchorId)
                          ? 'true'
                          : 'false'
                      }
                      data-blank={cell.isBlank ? 'true' : 'false'}
                      key={`${cell.cellId ?? cell.anchorId ?? 'cell'}-${rowIndex}-${cellIndex}`}
                      rowSpan={cell.rowSpan}
                      colSpan={cell.colSpan}
                    >
                      {cell.isBlank ? (
                        <span className="reading-v2-runtime__blank-marker-stack">
                          {(cell.anchorIds && cell.anchorIds.length > 0 ? cell.anchorIds : cell.anchorId ? [cell.anchorId] : [])
                            .map((anchorId) => (
                              <span className="reading-v2-runtime__blank-marker" key={anchorId}>
                                Q{anchorQuestionNumbers.get(anchorId) ?? '?'}
                              </span>
                            ))}
                        </span>
                      ) : <ReadingV2FormattedText text={cell.text} />}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    );
  }

  if (stimulus.content.kind === 'flowchart-content') {
    return (
      <section className="reading-v2-runtime__structured-overview" aria-label="Structured flowchart overview" data-kind="flowchart">
        <h2>{stimulus.title ?? 'Flowchart'}</h2>
        <ol>
          {stimulus.content.steps.map((step) => (
            <li data-active={step.anchorId && activeAnchorId === step.anchorId ? 'true' : 'false'} key={step.stepId}>
              {step.anchorId && anchorQuestionNumbers.has(step.anchorId) ? (
                <span className="reading-v2-runtime__blank-marker">
                  Q{anchorQuestionNumbers.get(step.anchorId)}
                </span>
              ) : null}
              <ReadingV2FormattedText text={step.text} />
            </li>
          ))}
        </ol>
      </section>
    );
  }

  if (stimulus.content.kind === 'diagram-content') {
    return (
      <section className="reading-v2-runtime__structured-overview" aria-label="Zoomable diagram overview" data-kind="diagram">
        <h2>{stimulus.title ?? 'Diagram'}</h2>
        {stimulus.content.imageUrl ? (
          <img src={stimulus.content.imageUrl} alt={stimulus.title?.trim() || 'Diagram for labelling'} />
        ) : (
          <p>No diagram image available.</p>
        )}
        <ul aria-label="Diagram answer targets">
          {stimulus.content.hotspots.map((hotspot) => (
            <li data-active={activeAnchorId === hotspot.anchorId ? 'true' : 'false'} key={hotspot.anchorId}>
              <span className="reading-v2-runtime__blank-marker">
                Q{anchorQuestionNumbers.get(hotspot.anchorId) ?? '?'}
              </span>
            </li>
          ))}
        </ul>
      </section>
    );
  }

  return <p><ReadingV2FormattedText text={stimulus.content.alt} /></p>;
}

export interface PassageTabsProps {
  readonly sections: readonly ReadingV2ProjectedSection[];
  readonly activeSectionId: string;
  readonly getSectionProgress: (section: ReadingV2ProjectedSection) => string;
  readonly onSelectSection: (section: ReadingV2ProjectedSection) => void;
  readonly variant: 'desktop' | 'phone';
}

export function PassageTabs({
  sections,
  activeSectionId,
  getSectionProgress,
  onSelectSection,
  variant,
}: PassageTabsProps) {
  return (
    <nav className={`reading-v2-runtime__passage-tabs reading-v2-runtime__passage-tabs--${variant}`} aria-label="Passage tabs">
      {sections.map((section, index) => (
        <button
          className="reading-v2-runtime__passage-tab"
          key={section.sectionId}
          type="button"
          aria-pressed={section.sectionId === activeSectionId}
          onClick={() => onSelectSection(section)}
        >
          <span>{getPassageLabel(index)}</span>
          <small>{getSectionProgress(section)}</small>
        </button>
      ))}
    </nav>
  );
}
