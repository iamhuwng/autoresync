import type { ReactNode } from 'react';
import { ChoiceEditor } from './ChoiceEditor';
import { JudgementEditor } from './JudgementEditor';
import { MatchingEditor } from './MatchingEditor';
import { NoteCompletionEditor } from './NoteCompletionEditor';
import type { ReadingV2TaskEditorProps } from './readingV2EditorHelpers';
import { SentenceCompletionEditor } from './SentenceCompletionEditor';
import { ShortAnswerEditor } from './ShortAnswerEditor';
import { SummaryCompletionEditor } from './SummaryCompletionEditor';

export interface ReadingV2TaskEditorDispatcherProps extends ReadingV2TaskEditorProps {
  /**
   * Delegates the 3 structured task types (`table-completion`, `flowchart-completion`, `diagram-labeling`)
   * to the legacy renderer in `ReadingV2BuildWorkspace.tsx` until Slice B2c extracts them.
   */
  readonly renderLegacyStructuredEditor: (props: ReadingV2TaskEditorProps) => ReactNode;
}

export function ReadingV2TaskEditorDispatcher({
  renderLegacyStructuredEditor,
  ...props
}: ReadingV2TaskEditorDispatcherProps) {
  switch (props.taskGroup.officialTaskType) {
    case 'multiple-choice':
    case 'multiple-select':
      return <ChoiceEditor {...props} />;
    case 'true-false-not-given':
    case 'yes-no-not-given':
      return <JudgementEditor {...props} />;
    case 'sentence-completion':
      return <SentenceCompletionEditor {...props} />;
    case 'short-answer':
      return <ShortAnswerEditor {...props} />;
    case 'summary-completion-text':
    case 'summary-completion-list':
      return <SummaryCompletionEditor {...props} />;
    case 'note-completion':
      return <NoteCompletionEditor {...props} />;
    case 'matching-headings':
    case 'matching-information':
    case 'matching-features':
    case 'matching-sentence-endings':
      return <MatchingEditor {...props} />;
    case 'table-completion':
    case 'flowchart-completion':
    case 'diagram-labeling':
      return <>{renderLegacyStructuredEditor(props)}</>;
  }
}
