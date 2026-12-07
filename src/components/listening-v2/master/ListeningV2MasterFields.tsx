import { useId } from 'react';
import type { ListeningV2Visibility } from '../../../services/listening-v2/listeningV2Publish.types';
import type { ListeningV2MasterPartRef } from '../../../services/listening-v2/listeningV2MasterComposition.service';
import type { ProjectedPartRange } from './ListeningV2MasterPartRow';

export function MasterMetadataFields(props: {
  readonly title: string;
  readonly errors: { readonly title: string; readonly duration: string };
  readonly disabled: boolean;
  readonly durationMinutes: number;
  readonly visibility: ListeningV2Visibility;
  readonly onTitleChange: (value: string) => void;
  readonly onDurationChange: (value: number) => void;
  readonly onVisibilityChange: (value: ListeningV2Visibility) => void;
}) {
  const id = useId();
  return (
    <div className="listening-v2-master-modal__meta-grid">
      <label className="listening-v2-master-modal__field">
        <span>Master title</span>
        <input
          aria-label="Master title"
          aria-invalid={Boolean(props.errors.title)}
          aria-describedby={props.errors.title ? id + '-title' : undefined}
          required
          disabled={props.disabled}
          value={props.title}
          onChange={(e) => props.onTitleChange(e.target.value)}
        />
        {props.errors.title && <span className="listening-v2-master-modal__footer-error" id={id + '-title'}>{props.errors.title}</span>}
      </label>
      <label className="listening-v2-master-modal__field">
        <span>Duration (min)</span>
        <input
          type="number"
          aria-label="Duration (min)"
          aria-invalid={Boolean(props.errors.duration)}
          aria-describedby={props.errors.duration ? id + '-duration' : undefined}
          disabled={props.disabled}
          required
          min={5}
          max={180}
          value={Number.isNaN(props.durationMinutes) ? '' : props.durationMinutes}
          onChange={(e) => props.onDurationChange(e.target.valueAsNumber)}
        />
        {props.errors.duration && <span className="listening-v2-master-modal__footer-error" id={id + '-duration'}>{props.errors.duration}</span>}
      </label>
      <label className="listening-v2-master-modal__field">
        <span>Visibility</span>
        <select
          aria-label="Visibility"
          disabled={props.disabled}
          value={props.visibility}
          onChange={(e) => props.onVisibilityChange(e.target.value as ListeningV2Visibility)}
        >
          <option value="private">Private</option>
          <option value="public">Public</option>
        </select>
      </label>
    </div>
  );
}

export function MasterNumberingReview(props: {
  readonly parts: readonly ListeningV2MasterPartRef[];
  readonly projectedRanges: readonly ProjectedPartRange[];
  readonly initialQuestionTotal: number;
  readonly currentQuestionTotal: number;
  readonly confirmed: boolean;
  readonly disabled: boolean;
  readonly onConfirmChange: (checked: boolean) => void;
}) {
  return (
    <section className="listening-v2-master-modal__numbering-review" aria-label="Numbering review">
      <h3>Numbering review</h3>
      <p>
        {props.parts
          .map((_, idx) => `Part ${idx + 1}: ${props.projectedRanges[idx]!.label.split(' · ')[0]}`)
          .join(' · ')}
        {` — ${props.currentQuestionTotal} questions`}
        {props.initialQuestionTotal !== props.currentQuestionTotal ? ` (was ${props.initialQuestionTotal})` : ''}
      </p>
      <label className="listening-v2-master-modal__numbering-checkbox">
        <input
          type="checkbox"
          checked={props.confirmed}
          disabled={props.disabled}
          onChange={(event) => props.onConfirmChange(event.target.checked)}
        />
        <span>I reviewed the part order and question numbering.</span>
      </label>
    </section>
  );
}

