import React, { useEffect, useMemo, useState } from 'react';
import { StudentOverlaySurface } from '../ui';
import { toast } from '../../modern';
import {
  deleteEvent,
  formatMinuteAs24h,
  formatVietnamDateHeading,
  updateOccurrenceStatus,
  type AgendaEditScope,
  type OccurrenceStatus,
  type PersonalAgendaEvent,
  type PersonalAgendaOccurrence,
} from '../../../services/studentAgenda.service';
import {
  loadAuthorizedStudentCatalogue,
  type StudentMaterialSearchItem,
} from '../../../services/studentMaterialSearch.service';
import { buildPublicBookLaunchTarget } from '../library';
import type { StudentPracticeQueryInput } from '../../../constants/routeQuerySchemas';
import {
  EDIT_SCOPE_OPTIONS,
  OCCURRENCE_STATUS_OPTIONS,
  formatRecurrenceSummary,
  formatReminderLeadLabel,
  getEventTypeMeta,
  mapSearchItemToMaterialRefKind,
} from './agendaUiModel';
import './studentAgenda.css';

export interface AgendaLinkedMaterialLaunchTarget {
  readonly materialId: string;
  readonly query?: StudentPracticeQueryInput;
}

export interface AgendaEventDetailSheetProps {
  open: boolean;
  isMobile: boolean;
  studentId: string;
  agendaAvailable?: boolean;
  remindersEnabled: boolean;
  event: PersonalAgendaEvent | null;
  occurrence: PersonalAgendaOccurrence | null;
  onClose: () => void;
  onEdit: (event: PersonalAgendaEvent, occurrence: PersonalAgendaOccurrence) => void;
  onUpdated: () => void;
  onOpenLinkedMaterial: (
    item: StudentMaterialSearchItem,
    launchTarget: AgendaLinkedMaterialLaunchTarget,
  ) => void;
  onTrackAction?: (action: string, metadata?: Record<string, unknown>) => void;
}

/**
 * Personal Event Inspection & Planning-Only Status Sheet (PRD 0064 Stream P — AG-5, AG-7, AG-8).
 *
 * - Displays event schedule, type (never "manually added"), recurrence, optional reminder,
 *   planning-only status (`Planned` / `Done` / `Skipped` — clearly non-academic), and linked material.
 * - Linked material safety (`AG-7`): verifies against the student's authorized public catalogue.
 *   If revoked or removed, renders a safe unavailable notice WITHOUT leaking protected titles,
 *   while keeping Edit and Delete completely functional.
 */
export const AgendaEventDetailSheet: React.FC<AgendaEventDetailSheetProps> = ({
  open,
  isMobile,
  studentId,
  agendaAvailable = true,
  remindersEnabled,
  event,
  occurrence,
  onClose,
  onEdit,
  onUpdated,
  onOpenLinkedMaterial,
  onTrackAction,
}) => {
  const [catalogue, setCatalogue] = useState<readonly StudentMaterialSearchItem[]>([]);
  const [catalogueState, setCatalogueState] = useState<'idle' | 'loading' | 'loaded' | 'error'>('idle');
  const [statusSaving, setStatusSaving] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleteScope, setDeleteScope] = useState<AgendaEditScope>('this_occurrence');
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    setConfirmingDelete(false);
    setDeleteScope('this_occurrence');
  }, [occurrence?.occurrenceId, open]);

  useEffect(() => {
    if (!open || !studentId || !occurrence?.linkedMaterial) {
      setCatalogueState('idle');
      return undefined;
    }
    let cancelled = false;
    setCatalogueState('loading');
    // Force fresh authorized catalogue check so recently revoked materials never render from the 2-minute cache (AG-7)
    void loadAuthorizedStudentCatalogue(studentId, { forceRefresh: true })
      .then((items) => {
        if (!cancelled) {
          setCatalogue(items);
          setCatalogueState('loaded');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCatalogue([]);
          setCatalogueState('error');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [occurrence?.linkedMaterial, open, studentId]);

  const authorizedLinkedItem = useMemo(() => {
    const linked = occurrence?.linkedMaterial;
    if (!linked || catalogueState !== 'loaded') return null;
    // Match strictly by BOTH canonical materialId AND materialRefKind (never cross-kind ID fallback)
    return (
      catalogue.find(
        (item) =>
          item.materialId === linked.materialId
          && mapSearchItemToMaterialRefKind(item) === linked.materialRefKind,
      ) ?? null
    );
  }, [catalogue, catalogueState, occurrence?.linkedMaterial]);

  if (!event || !occurrence) return null;

  const typeMeta = getEventTypeMeta(occurrence.eventType);
  const isRecurring = event.recurrence.frequency !== 'none';
  const startLabel = formatMinuteAs24h(occurrence.startMinute);
  const endLabel = formatMinuteAs24h(occurrence.startMinute + occurrence.durationMinutes);
  const dateHeading = formatVietnamDateHeading(occurrence.localDate);

  const handleStatusChange = async (nextStatus: OccurrenceStatus) => {
    if (statusSaving || occurrence.status === nextStatus) return;
    setStatusSaving(true);
    try {
      await updateOccurrenceStatus(studentId, occurrence.occurrenceId, nextStatus);
      onTrackAction?.('updatePersonalEventStatus', { status: nextStatus });
      const label = nextStatus === 'done' ? 'Done' : nextStatus === 'skipped' ? 'Skipped' : 'Planned';
      toast.success(`Marked "${occurrence.title}" as ${label}.`);
      onUpdated();
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Could not update event status.';
      toast.error(msg);
    } finally {
      setStatusSaving(false);
    }
  };

  const handleDelete = async () => {
    if (deleting) return;
    setDeleting(true);
    try {
      const scope = isRecurring ? deleteScope : 'this_occurrence';
      const res = await deleteEvent(studentId, event.eventId, {
        scope,
        occurrenceId: occurrence.occurrenceId,
        occurrenceDate: occurrence.localDate,
      });
      onTrackAction?.('deletePersonalEvent', {
        scope,
        deletedCount: res.deletedOccurrenceIds.length,
      });
      toast.success(
        res.preservedPastCount > 0
          ? `Removed ${res.deletedOccurrenceIds.length} upcoming occurrence${res.deletedOccurrenceIds.length === 1 ? '' : 's'}. Past occurrences were kept.`
          : `Deleted "${occurrence.title}".`,
      );
      onUpdated();
      onClose();
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Could not delete event.';
      toast.error(msg);
    } finally {
      setDeleting(false);
    }
  };

  const handleOpenMaterial = () => {
    if (!authorizedLinkedItem) return;
    const launchTarget: AgendaLinkedMaterialLaunchTarget =
      authorizedLinkedItem.materialKind === 'book'
        ? buildPublicBookLaunchTarget(authorizedLinkedItem.materialId)
        : { materialId: authorizedLinkedItem.materialId };
    onTrackAction?.('openLinkedMaterialFromAgenda', {
      materialId: authorizedLinkedItem.materialId,
      materialKind: authorizedLinkedItem.materialKind,
    });
    onOpenLinkedMaterial(authorizedLinkedItem, launchTarget);
  };

  return (
    <StudentOverlaySurface
      open={open}
      onClose={() => {
        if (!deleting && !statusSaving) onClose();
      }}
      variant={isMobile ? 'bottom-sheet' : 'slide-over'}
      title={occurrence.title}
      description={typeMeta.label}
      testId="agenda-event-detail-sheet"
      footer={
        !agendaAvailable ? undefined : confirmingDelete ? (
          <div className="student-agenda-form__footer-stack">
            <button
              type="button"
              className="student-btn student-btn--danger"
              style={{ width: '100%' }}
              disabled={deleting}
              onClick={() => {
                void handleDelete();
              }}
              data-testid="agenda-detail-confirm-delete-btn"
            >
              {deleting ? 'Deleting…' : 'Confirm delete'}
            </button>
            <button
              type="button"
              className="student-btn"
              style={{ width: '100%' }}
              disabled={deleting}
              onClick={() => setConfirmingDelete(false)}
            >
              Cancel
            </button>
          </div>
        ) : (
          <div style={{ display: 'flex', gap: 10 }}>
            <button
              type="button"
              className="student-btn student-btn--primary"
              style={{ flex: 1 }}
              onClick={() => onEdit(event, occurrence)}
              data-testid="agenda-detail-edit-btn"
            >
              Edit event
            </button>
            <button
              type="button"
              className="student-btn student-btn--danger-outline"
              onClick={() => setConfirmingDelete(true)}
              data-testid="agenda-detail-delete-btn"
            >
              Delete
            </button>
          </div>
        )
      }
    >
      <div className="student-agenda-detail">
        <dl className="student-agenda-detail__meta-list">
          <div className="student-agenda-detail__meta-row">
            <dt>Date</dt>
            <dd>{dateHeading}</dd>
          </div>
          <div className="student-agenda-detail__meta-row">
            <dt>Time</dt>
            <dd>
              {startLabel} – {endLabel} ({occurrence.durationMinutes} min · Vietnam time)
            </dd>
          </div>
          <div className="student-agenda-detail__meta-row">
            <dt>Repeat</dt>
            <dd>{formatRecurrenceSummary(event.recurrence)}</dd>
          </div>
          {remindersEnabled && (
            <div className="student-agenda-detail__meta-row">
              <dt>In-app reminder</dt>
              <dd>{formatReminderLeadLabel(occurrence.reminderLeadMinutes)}</dd>
            </div>
          )}
        </dl>

        {agendaAvailable ? (
          <div className="student-field">
            <span className="student-field__label">Personal planning status</span>
            <div
              className="student-agenda-detail__status-group"
              role="group"
              aria-label="Personal planning status"
            >
              {OCCURRENCE_STATUS_OPTIONS.map((opt) => {
                const active = occurrence.status === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={active}
                    disabled={statusSaving}
                    className={`student-agenda-detail__status-btn ${active ? 'student-agenda-detail__status-btn--active' : ''}`}
                    onClick={() => {
                      void handleStatusChange(opt.value);
                    }}
                    data-testid={`agenda-status-btn-${opt.value}`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <p className="student-agenda-form__helper">
              Personal planning only — never changes homework completion, attempts, or grades.
            </p>
          </div>
        ) : (
          <div className="student-field">
            <span className="student-field__label">Personal planning status</span>
            <p className="student-agenda-form__helper">
              {OCCURRENCE_STATUS_OPTIONS.find((opt) => opt.value === occurrence.status)?.label ?? 'Planned'} · Read-only while personal agenda editing is unavailable.
            </p>
          </div>
        )}

        {occurrence.linkedMaterial && (
          <div
            className={`student-agenda-detail__material-card ${
              catalogueState === 'loaded' && !authorizedLinkedItem
                ? 'student-agenda-detail__material-card--unavailable'
                : ''
            }`}
            data-testid="agenda-detail-linked-material"
          >
            <span className="student-field__label">Linked study material</span>
            {catalogueState === 'loading' ? (
              <p className="student-agenda-form__helper">Checking material availability…</p>
            ) : authorizedLinkedItem ? (
              <>
                <strong style={{ fontSize: '0.9rem', color: '#333C32' }}>
                  {authorizedLinkedItem.title}
                </strong>
                <div>
                  <button
                    type="button"
                    className="student-btn"
                    onClick={handleOpenMaterial}
                    data-testid="agenda-detail-open-material-btn"
                  >
                    {authorizedLinkedItem.materialKind === 'book' ? 'Open book' : 'Open material'}
                  </button>
                </div>
              </>
            ) : (
              /* AG-7: Fail-closed safe notice — NEVER leak stored displayFallbackLabel when unavailable/revoked */
              <p
                className="student-agenda-form__helper"
                style={{ color: '#6E3524' }}
                data-testid="agenda-linked-material-unavailable"
              >
                Linked study material is no longer available. You can still edit or delete this event.
              </p>
            )}
          </div>
        )}

        {confirmingDelete && isRecurring && (
          <fieldset className="student-agenda-form__scope-group" data-testid="agenda-detail-delete-scope">
            <legend className="student-field__label">Which occurrences to delete?</legend>
            {EDIT_SCOPE_OPTIONS.map((opt) => (
              <label key={opt.value} className="student-agenda-form__scope-option">
                <input
                  type="radio"
                  name="detail-delete-scope"
                  value={opt.value}
                  checked={deleteScope === opt.value}
                  onChange={() => setDeleteScope(opt.value)}
                />
                <span>
                  <strong>{opt.label}</strong>
                  <br />
                  <small style={{ color: '#6B665B' }}>{opt.description}</small>
                </span>
              </label>
            ))}
            <p className="student-agenda-form__helper">Past occurrences are never changed.</p>
          </fieldset>
        )}
      </div>
    </StudentOverlaySurface>
  );
};
