import { CourseDialogFeedback } from '../course/CourseDialogFeedback';
import { useFeatureTracking } from '../../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../../config/featureRegistry';
/**
 * Create Session Modal
 * Modal for creating new test sessions
 */

import React, { useState, useEffect } from 'react';
import { NativeDialog } from '../assignment/NativeDialog';
import { toast } from '../modern/ToastNotification';
import '../course/CourseSubsurfaces.css';
import { createSession, SessionMode } from '../../services/sessionManager';
import { getClasses } from '../../services/classManager';
import { useAuth } from '../../hooks/useAuth';

interface CreateSessionModalProps {
  opened: boolean;
  onClose: () => void;
  onSessionCreated: (sessionCode: string, mode: string) => void;
  courseId?: string | null;
  courseName?: string | null;
  moduleId?: string | null;
  testId?: string | null;
}

export const CreateSessionModal: React.FC<CreateSessionModalProps> = ({
  opened,
  onClose,
  onSessionCreated,
  courseId,
  courseName,
  moduleId,
  testId,
}) => {
  const { trackAction } = useFeatureTracking(FEATURE_IDS.liveSessions, { trackPageView: false });
  const mode = 'test';
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [classes, setClasses] = useState<{ value: string; label: string }[]>([]);
  const [selectedClassId, setSelectedClassId] = useState<string | null>(null);
  const { user } = useAuth();

  // Load teacher's classes on mount

  const [accessControl, setAccess] = useState('public');
  const [allowAnonymous, setGuest] = useState(true);
  useEffect(() => {
    let current = true;
    setClasses([]);
    setSelectedClassId(null);
    setAccess('public');
    setGuest(true);
    setError('');
    if (opened && user?.uid)
      getClasses(user.uid)
        .then((rows) => {
          if (current)
            setClasses(
              rows.map((row) => ({
                value: row.id,
                label: row.classCode ? row.name + ' (' + row.classCode + ')' : row.name,
              })),
            );
        })
        .catch(() => {
          if (current) setError('Failed to load classes.');
        });
    return () => {
      current = false;
    };
  }, [opened, user?.uid]);
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (creating || !user?.uid) return;
    setCreating(true);
    setError('');
    try {
      trackAction('createSession');
      const result = await createSession({
        mode: SessionMode.TEST,
        ...(testId ? { testId } : {}),
        classId: selectedClassId,
        courseId: courseId || null,
        moduleId: moduleId || null,
        createdBy: user.uid,
        settings: { allowLateJoin: true, showLeaderboard: true, allowAnonymous, accessControl },
      });
      if (!result.success || !result.sessionCode) throw new Error();
      toast.success('Session created.');
      onSessionCreated(result.sessionCode, mode);
      onClose();
    } catch {
      setError('Failed to create session. Please try again.');
      toast.error('Failed to create session.');
    } finally {
      setCreating(false);
    }
  }
  return (
    <NativeDialog
      opened={opened}
      onClose={onClose}
      busy={creating}
      className="teacher-modal-dialog"
      title="Create New Session"
    >
      <CourseDialogFeedback />
      <form className="course-subsurface" onSubmit={submit}>
        {courseName && (
          <div className="course-panel">
            This session is for: <strong>{courseName}</strong>
          </div>
        )}
        <div className="course-panel">
          <strong>Test Mode</strong>
          <small>Self-paced, IELTS-style</small>
        </div>
        <fieldset disabled={creating}>
          <legend>Access Control</legend>
          <div className="course-row">
            {['public', 'class-only'].map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={accessControl === value}
                onClick={() => setAccess(value)}
              >
                {value === 'public' ? 'Public' : 'Class Only'}
              </button>
            ))}
          </div>
          <small>
            {accessControl === 'public'
              ? 'Anyone with the session code can join'
              : 'Only students enrolled in your class can join'}
          </small>
          <label>
            Link to Class (Optional)
            <select
              value={selectedClassId || ''}
              onChange={(e) => setSelectedClassId(e.target.value || null)}
            >
              <option value="">Standalone session</option>
              {classes.map((row) => (
                <option key={row.value} value={row.value}>
                  {row.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              checked={allowAnonymous}
              onChange={(e) => setGuest(e.target.checked)}
            />
            Allow Guest Access
          </label>
        </fieldset>
        {error && <div role="alert">{error}</div>}
        <div className="teacher-confirm-dialog__actions">
          <button type="button" onClick={onClose} disabled={creating}>
            Cancel
          </button>
          <button disabled={creating || !user?.uid} className="is-primary">
            {creating ? 'Creating...' : 'Create Session'}
          </button>
        </div>
      </form>
    </NativeDialog>
  );
};
