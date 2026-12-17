import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { IconAlertCircle, IconChevronDown, IconChevronRight } from '@tabler/icons-react';
import { NativeDialog, setNativeDialogAutofocus } from '../../components/assignment/NativeDialog';
import { classManager } from '../../services/classManager';
import { isTeacherScheduleWorkerConfigured } from '../../services/teacherSchedule.service';
import {
  createClassWithSchedule,
  createOperationId,
  isClassScheduleWorkerError,
} from '../../services/classScheduleAttendance.service';
import { toast } from '../../components/modern/ToastNotification';
import type { ClassScheduleSlot, CreateClassRequest } from '../../types/class.types';
import {
  ClassScheduleSlotEditor,
  createDefaultScheduleSlot,
  createDefaultTermEditorState,
  resolveTermPreview,
  type ClassTermEditorState,
} from './ClassScheduleSlotEditor';
import '../../components/teacher-ui/TeacherConfirmDialog.css';

export interface CreateClassDialogProps {
  readonly open: boolean;
  readonly userId?: string;
  readonly onClose: () => void;
  readonly onCreated: (created?: { classId?: string; classCode?: string }) => void;
}

export const CreateClassDialog: React.FC<CreateClassDialogProps> = ({
  open,
  userId,
  onClose,
  onCreated,
}) => {
  const formId = useId();
  const nameId = useId();
  const descId = useId();
  const maxId = useId();
  const moreOptionsId = useId();

  const alertRef = useRef<HTMLDivElement | null>(null);
  const maxInputRef = useRef<HTMLInputElement | null>(null);
  const operationIdRef = useRef<string>(createOperationId('create'));

  const workerConfigured = isTeacherScheduleWorkerConfigured();

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [maxStudents, setMaxStudents] = useState<number>(50);
  const [allowLateJoin, setAllowLateJoin] = useState(true);
  const [requireEmail, setRequireEmail] = useState(false);
  const [moreOptionsOpen, setMoreOptionsOpen] = useState(false);

  const [slots, setSlots] = useState<ClassScheduleSlot[]>(() => [createDefaultScheduleSlot(1)]);
  const [termState, setTermState] = useState<ClassTermEditorState>(() =>
    createDefaultTermEditorState(),
  );

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = useCallback(() => {
    setName('');
    setDescription('');
    setMaxStudents(50);
    setAllowLateJoin(true);
    setRequireEmail(false);
    setMoreOptionsOpen(false);
    setSlots([createDefaultScheduleSlot(1)]);
    setTermState(createDefaultTermEditorState());
    setError(null);
    operationIdRef.current = createOperationId('create');
  }, []);

  useEffect(() => {
    if (!open) {
      reset();
    }
  }, [open, reset]);

  const scrollAlertIntoView = useCallback(() => {
    requestAnimationFrame(() => {
      alertRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }, []);

  const handleClose = useCallback(() => {
    if (busy) return;
    reset();
    onClose();
  }, [busy, onClose, reset]);

  const handleSlotsChange = useCallback((nextSlots: ClassScheduleSlot[]) => {
    setSlots(nextSlots);
    operationIdRef.current = createOperationId('create');
    setError((prev) => (prev ? null : prev));
  }, []);

  const handleTermStateChange = useCallback((nextTerm: ClassTermEditorState) => {
    setTermState(nextTerm);
    operationIdRef.current = createOperationId('create');
    setError((prev) => (prev ? null : prev));
  }, []);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);

    const trimmedName = name.trim();
    if (trimmedName.length < 3) {
      setError('Class name must be at least 3 characters.');
      scrollAlertIntoView();
      return;
    }

    if (
      !Number.isFinite(maxStudents)
      || !Number.isInteger(maxStudents)
      || maxStudents < 1
      || maxStudents > 200
    ) {
      setMoreOptionsOpen(true);
      setError('Max students must be a whole number between 1 and 200.');
      requestAnimationFrame(() => {
        maxInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        maxInputRef.current?.focus();
      });
      return;
    }

    if (!userId) {
      setError('Teacher authentication is required to create a class.');
      scrollAlertIntoView();
      return;
    }

    if (!workerConfigured) {
      setBusy(true);
      try {
        const request: CreateClassRequest = {
          name: trimmedName,
          description: description.trim() || undefined,
          settings: {
            allowLateJoin,
            requireEmail,
            maxStudents,
          },
        };

        const result = await classManager.createClass(request, userId);
        if (!result.success) {
          const message = result.error || 'Could not create class.';
          setError(message);
          toast.error(message);
          scrollAlertIntoView();
          return;
        }

        const codeSuffix = result.classCode ? ` (code ${result.classCode})` : '';
        toast.success(`Created class "${trimmedName}"${codeSuffix}.`);
        reset();
        onCreated({ classId: result.classId, classCode: result.classCode });
        onClose();
      } catch (err) {
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'An unexpected error occurred while creating the class.';
        setError(message);
        toast.error(message);
        scrollAlertIntoView();
      } finally {
        setBusy(false);
      }
      return;
    }

    const preview = resolveTermPreview(termState, slots, {
      requireFutureOrTodayStart: true,
    });
    if (!preview.ok) {
      setError(preview.message);
      scrollAlertIntoView();
      return;
    }

    setBusy(true);
    try {
      const response = await createClassWithSchedule({
        operationId: operationIdRef.current,
        name: trimmedName,
        description: description.trim() || undefined,
        term: {
          startDate: preview.term.startDate,
          endDate: preview.term.endDate,
          plannedSessionCount: preview.term.plannedSessionCount,
        },
        schedule: {
          slots,
          timezone: 'Asia/Ho_Chi_Minh',
        },
        settings: {
          allowLateJoin,
          requireEmail,
          maxStudents,
        },
      });

      const codeSuffix = response.classCode ? ` (code ${response.classCode})` : '';
      toast.success(`Created class "${trimmedName}"${codeSuffix}.`);
      reset();
      onCreated({ classId: response.classId, classCode: response.classCode });
      onClose();
    } catch (err) {
      if (
        isClassScheduleWorkerError(err)
        && (err.status === 409
          || err.code === 'OVERLAP_CONFLICT'
          || err.code === 'IDEMPOTENCY_CONFLICT'
          || err.code === 'CLASS_CODE_TAKEN')
      ) {
        operationIdRef.current = createOperationId('create');
      }
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'An unexpected error occurred while creating the class.';
      setError(message);
      toast.error(message);
      scrollAlertIntoView();
    } finally {
      setBusy(false);
    }
  };

  return (
    <NativeDialog
      opened={open}
      onClose={handleClose}
      title="Create New Class"
      size="md"
      busy={busy}
      className="teacher-modal-dialog"
      footerEndAligned
      footer={
        <div className="teacher-confirm-dialog__actions">
          <button
            type="button"
            className="teacher-confirm-dialog__btn"
            disabled={busy}
            onClick={handleClose}
          >
            Cancel
          </button>
          <button
            type="submit"
            form={formId}
            className="teacher-confirm-dialog__btn is-primary"
            disabled={busy}
          >
            {busy ? 'Creating...' : 'Create Class'}
          </button>
        </div>
      }
    >
      <form id={formId} className="tc-create-form" onSubmit={handleSubmit} noValidate>
        {error ? (
          <div ref={alertRef} className="tc-dialog-alert" role="alert">
            <IconAlertCircle size={15} stroke={1.8} aria-hidden="true" />
            <span>{error}</span>
          </div>
        ) : null}

        <div className="tc-field">
          <label htmlFor={nameId}>Class Name *</label>
          <input
            id={nameId}
            type="text"
            placeholder="e.g., IELTS 6.5 Evening"
            value={name}
            disabled={busy}
            ref={setNativeDialogAutofocus}
            onChange={(event) => {
              setName(event.currentTarget.value);
              operationIdRef.current = createOperationId('create');
              if (error) setError(null);
            }}
            required
          />
        </div>

        {workerConfigured ? (
          <ClassScheduleSlotEditor
            slots={slots}
            onSlotsChange={handleSlotsChange}
            termState={termState}
            onTermStateChange={handleTermStateChange}
            disabled={busy}
            requireFutureOrTodayStart
          />
        ) : null}

        <div className="tc-collapsible">
          <button
            type="button"
            className="tc-collapsible__trigger"
            aria-expanded={moreOptionsOpen}
            aria-controls={moreOptionsId}
            disabled={busy}
            onClick={() => setMoreOptionsOpen((prev) => !prev)}
          >
            {moreOptionsOpen ? (
              <IconChevronDown size={15} stroke={2} aria-hidden="true" />
            ) : (
              <IconChevronRight size={15} stroke={2} aria-hidden="true" />
            )}
            <span>More options</span>
          </button>

          {moreOptionsOpen ? (
            <div id={moreOptionsId} className="tc-collapsible__body">
              <div className="tc-field">
                <label htmlFor={descId}>Description (Optional)</label>
                <textarea
                  id={descId}
                  rows={2}
                  placeholder="Course focus or cohort notes"
                  value={description}
                  disabled={busy}
                  onChange={(event) => {
                    setDescription(event.currentTarget.value);
                    operationIdRef.current = createOperationId('create');
                  }}
                />
              </div>

              <div className="tc-field tc-field--compact">
                <label htmlFor={maxId}>Max Students (1–200)</label>
                <input
                  ref={maxInputRef}
                  id={maxId}
                  type="number"
                  min={1}
                  max={200}
                  step={1}
                  value={Number.isNaN(maxStudents) ? '' : maxStudents}
                  disabled={busy}
                  onChange={(event) => {
                    const raw = event.currentTarget.value;
                    setMaxStudents(raw === '' ? Number.NaN : Number(raw));
                    operationIdRef.current = createOperationId('create');
                    if (error) setError(null);
                  }}
                />
              </div>

              <div className="tc-toggle-group">
                <label className="tc-toggle-row">
                  <input
                    type="checkbox"
                    checked={allowLateJoin}
                    disabled={busy}
                    onChange={(event) => {
                      setAllowLateJoin(event.currentTarget.checked);
                      operationIdRef.current = createOperationId('create');
                    }}
                  />
                  <span>
                    <strong>Allow late join</strong>
                    <small>Students can join after assignments have started.</small>
                  </span>
                </label>
                <label className="tc-toggle-row">
                  <input
                    type="checkbox"
                    checked={requireEmail}
                    disabled={busy}
                    onChange={(event) => {
                      setRequireEmail(event.currentTarget.checked);
                      operationIdRef.current = createOperationId('create');
                    }}
                  />
                  <span>
                    <strong>Require email</strong>
                    <small>Students must have an email address to join.</small>
                  </span>
                </label>
              </div>
            </div>
          ) : null}
        </div>
      </form>
    </NativeDialog>
  );
};
