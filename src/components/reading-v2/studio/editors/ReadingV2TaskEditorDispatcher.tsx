import { ChoiceEditor } from './ChoiceEditor';
import { DiagramLabelingEditor } from './DiagramLabelingEditor';
import { FlowchartCompletionEditor } from './FlowchartCompletionEditor';
import { JudgementEditor } from './JudgementEditor';
import { MatchingEditor } from './MatchingEditor';
import { NoteCompletionEditor } from './NoteCompletionEditor';
import type { ReadingV2TaskEditorProps } from './readingV2EditorHelpers';
import { SentenceCompletionEditor } from './SentenceCompletionEditor';
import { ShortAnswerEditor } from './ShortAnswerEditor';
import { SummaryCompletionEditor } from './SummaryCompletionEditor';
import { TableCompletionEditor } from './TableCompletionEditor';

export function ReadingV2TaskEditorDispatcher(props: ReadingV2TaskEditorProps) {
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
      return <TableCompletionEditor {...props} />;
    case 'flowchart-completion':
      return <FlowchartCompletionEditor {...props} />;
    case 'diagram-labeling':
      return <DiagramLabelingEditor {...props} />;
  }
}
