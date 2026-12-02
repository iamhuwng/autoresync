import { useEffect, useId, useState, type ChangeEvent } from 'react';
import { HomeworkModalShell } from './HomeworkModalShell';

interface TemplateSaveModalProps {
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

  const handleSubmit = () => {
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
    <HomeworkModalShell
      isOpen={isOpen}
      onClose={onClose}
      disabledClose={submitting}
      title="Save Homework Template"
      subtitle="Save the current homework configuration for reuse."
      ariaLabel="Save homework template"
      size="md"
      zIndex={2250}
      usePortal
      footerEndAligned
      banner={
        activeError ? (
          <div id={errorId} role="alert" className="hw-banner hw-banner--error hw-banner--flush">
            {activeError}
          </div>
        ) : null
      }
      footer={
        <>
          <button
            type="button"
            className="hw-btn hw-btn--secondary"
            onClick={onClose}
            disabled={submitting}
          >
            Cancel
          </button>
          <button
            type="button"
            className="hw-btn hw-btn--primary"
            onClick={handleSubmit}
            disabled={submitting}
          >
            {submitting ? 'Saving...' : 'Save Template'}
          </button>
        </>
      }
    >
      <div className="hw-field">
        <label htmlFor={nameId} className="hw-label">
          Template Name <span className="hw-required" aria-hidden="true">*</span>
        </label>
        <input
          id={nameId}
          type="text"
          className="hw-input"
          value={name}
          aria-invalid={Boolean(localError)}
          aria-describedby={localError ? errorId : undefined}
          onChange={(event: ChangeEvent<HTMLInputElement>) => {
            setName(event.target.value);
            if (localError) setLocalError(null);
          }}
          placeholder="For example: Midterm practice template"
          required
        />
      </div>

      <div className="hw-field">
        <label htmlFor={descId} className="hw-label">
          Description (optional)
        </label>
        <textarea
          id={descId}
          className="hw-textarea"
          value={description}
          onChange={(event: ChangeEvent<HTMLTextAreaElement>) => setDescription(event.target.value)}
          placeholder="Add notes about when to reuse this template..."
          rows={4}
        />
      </div>
    </HomeworkModalShell>
  );
}

export default TemplateSaveModal;
