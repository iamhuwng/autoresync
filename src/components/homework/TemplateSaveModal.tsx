import { useEffect, useId, useState, type ChangeEvent, type FormEvent } from 'react';
import { IconAlertCircle, IconBookmark } from '@tabler/icons-react';
import { NativeDialog, setNativeDialogAutofocus } from '../assignment/NativeDialog';

export interface TemplateSaveModalProps {
  isOpen: boolean;
  submitting?: boolean;
  error?: string | null;
  existingTemplateNames?: string[];
  onClose: () => void;
  onSubmit: (values: { name: string; description: string }) => void;
}

export function TemplateSaveModal({
  isOpen,
  submitting = false,
  error = null,
  existingTemplateNames = [],
  onClose,
  onSubmit,
}: TemplateSaveModalProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const formId = useId();
  const nameId = useId();
  const descId = useId();
  const errorId = useId();

  useEffect(() => {
    if (!isOpen) return;
    setName('');
    setDescription('');
    setLocalError(null);
  }, [isOpen]);

  const activeError = localError || error;

  const handleSubmit = (event?: FormEvent) => {
    event?.preventDefault();
    const trimmedName = name.trim();
    const trimmedDescription = description.trim();

    if (!trimmedName) {
      setLocalError('Template name is required.');
      return;
    }

    const normalizedName = trimmedName.toLocaleLowerCase();
    const duplicate = existingTemplateNames.some(
      (existingName) => existingName.trim().toLocaleLowerCase() === normalizedName,
    );
    if (duplicate) {
      setLocalError('A template with this name already exists.');
      return;
    }

    setLocalError(null);
    onSubmit({
      name: trimmedName,
      description: trimmedDescription,
    });
  };

  return (
    <NativeDialog
      opened={isOpen}
      onClose={onClose}
      busy={submitting}
      title="Save Homework Template"
      ariaLabel="Save homework template"
      icon={
        <span className="assignment-dialog__icon-badge assignment-dialog__icon-badge--sage" aria-hidden="true">
          <IconBookmark size={16} stroke={1.9} />
        </span>
      }
      size="sm"
      className="teacher-modal-dialog"
      footerEndAligned
      footer={
        <>
          <button
            type="button"
            className="assignment-dialog__btn assignment-dialog__btn--secondary"
            onClick={onClose}
            disabled={submitting}
          >
            Cancel
          </button>
          <button
            type="submit"
            form={formId}
            className="assignment-dialog__btn assignment-dialog__btn--primary"
            disabled={submitting}
          >
            {submitting ? 'Saving...' : 'Save Template'}
          </button>
        </>
      }
    >
      <form id={formId} onSubmit={handleSubmit} noValidate className="assignment-dialog__field" style={{ gap: '0.85rem' }}>
        {activeError ? (
          <div id={errorId} role="alert" className="assignment-dialog__alert assignment-dialog__alert--error">
            <IconAlertCircle size={16} className="assignment-dialog__alert-icon" aria-hidden="true" />
            <span>{activeError}</span>
          </div>
        ) : null}

        <div className="assignment-dialog__field">
          <label htmlFor={nameId} className="assignment-dialog__label">
            Template Name <span className="hw-required" aria-hidden="true">*</span>
          </label>
          <input
            id={nameId}
            type="text"
            className="assignment-dialog__input"
            value={name}
            ref={setNativeDialogAutofocus}
            aria-invalid={Boolean(localError)}
            aria-describedby={localError ? errorId : undefined}
            onChange={(event: ChangeEvent<HTMLInputElement>) => {
              setName(event.target.value);
              if (localError) setLocalError(null);
            }}
            placeholder="e.g. Midterm Reading · 60 min"
            disabled={submitting}
            required
          />
        </div>

        <div className="assignment-dialog__field">
          <label htmlFor={descId} className="assignment-dialog__label">
            Description (optional)
          </label>
          <textarea
            id={descId}
            className="assignment-dialog__textarea"
            value={description}
            onChange={(event: ChangeEvent<HTMLTextAreaElement>) => setDescription(event.target.value)}
            placeholder="When to reuse this configuration..."
            rows={3}
            disabled={submitting}
          />
        </div>
      </form>
    </NativeDialog>
  );
}

export default TemplateSaveModal;
