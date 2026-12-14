import { useEffect, useId, useRef, useState } from 'react';
import { NativeDialog } from '@/components/assignment/NativeDialog';
import { toast } from '@/components/modern/ToastNotification';
import r2StorageService from '@/services/r2Storage';
import type { UserProfile } from '@/types/user.types';
import { resizeAvatarImage, validateAvatarFile } from './teacherProfileHelpers';

interface TeacherAvatarDialogProps {
  opened: boolean;
  userId?: string;
  currentAvatarUrl?: string;
  initials: string;
  saving: boolean;
  onClose: () => void;
  onSave: (
    data: Partial<UserProfile>,
    successMessage?: string,
  ) => Promise<boolean>;
  onDirtyChange: (dirty: boolean) => void;
  trackAction: (action: string, metadata?: Record<string, unknown>) => void;
}

export function TeacherAvatarDialog({
  opened,
  userId,
  currentAvatarUrl,
  initials,
  saving,
  onClose,
  onSave,
  onDirtyChange,
  trackAction,
}: TeacherAvatarDialogProps) {
  const fileInputId = useId();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [stagedFile, setStagedFile] = useState<File | null>(null);
  const [uploadedUrl, setUploadedUrl] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [pendingRemoval, setPendingRemoval] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState('');
  const [discardPrompt, setDiscardPrompt] = useState(false);

  const dirty = Boolean(stagedFile || pendingRemoval);
  const busy = saving || processing;
  const displayUrl = pendingRemoval ? null : (previewUrl || currentAvatarUrl || null);

  useEffect(() => {
    if (!opened) {
      setStagedFile(null);
      setUploadedUrl(null);
      setPendingRemoval(false);
      setError('');
      setDiscardPrompt(false);
      setPreviewUrl((current) => {
        if (current) URL.revokeObjectURL(current);
        return null;
      });
    }
  }, [opened]);

  useEffect(() => {
    onDirtyChange(opened && dirty);
  }, [dirty, opened, onDirtyChange]);

  useEffect(
    () => () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
    [previewUrl],
  );

  const resetAndClose = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setStagedFile(null);
    setUploadedUrl(null);
    setPendingRemoval(false);
    setError('');
    setDiscardPrompt(false);
    onDirtyChange(false);
    onClose();
  };

  const requestClose = () => {
    if (busy) return;
    if (dirty) {
      setDiscardPrompt(true);
      return;
    }
    resetAndClose();
  };

  const handleFileChange = async (selected: File | undefined) => {
    if (!selected) return;
    const validationError = validateAvatarFile(selected);
    if (validationError) {
      setError(validationError);
      toast.error(validationError);
      return;
    }

    setProcessing(true);
    setError('');
    try {
      const resized = await resizeAvatarImage(selected);
      const nextPreview = URL.createObjectURL(resized);
      setPreviewUrl((previous) => {
        if (previous) URL.revokeObjectURL(previous);
        return nextPreview;
      });
      setStagedFile(resized);
      setUploadedUrl(null);
      setPendingRemoval(false);
      setDiscardPrompt(false);
    } catch (reason) {
      const message =
        reason instanceof Error ? reason.message : 'Could not decode image.';
      setError(message);
      toast.error(message);
    } finally {
      setProcessing(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleStageRemove = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setStagedFile(null);
    setUploadedUrl(null);
    setPendingRemoval(Boolean(currentAvatarUrl));
    setError('');
    setDiscardPrompt(false);
  };

  const handleSave = async () => {
    if (!userId || !dirty || busy) return;
    setProcessing(true);
    setError('');
    try {
      if (stagedFile) {
        let nextAvatarUrl = uploadedUrl;
        if (!nextAvatarUrl) {
          const result = await r2StorageService.uploadAvatar(
            stagedFile,
            userId,
            currentAvatarUrl,
          );
          nextAvatarUrl = result.url;
          setUploadedUrl(nextAvatarUrl);
        }
        const saved = await onSave(
          { avatarUrl: nextAvatarUrl },
          'Profile photo updated.',
        );
        if (saved) {
          trackAction('updateAvatar', { action: 'upload' });
          resetAndClose();
        }
      } else if (pendingRemoval) {
        const saved = await onSave(
          { avatarUrl: null, photoURL: '' },
          'Profile photo removed.',
        );
        if (saved) {
          trackAction('updateAvatar', { action: 'remove' });
          resetAndClose();
        }
      }
    } catch (reason) {
      const message =
        reason instanceof Error && reason.message
          ? reason.message
          : 'Could not upload profile photo. Please try again.';
      setError(message);
      toast.error(message);
    } finally {
      setProcessing(false);
    }
  };

  return (
    <NativeDialog
      opened={opened}
      onClose={requestClose}
      title="Profile photo"
      size="sm"
      busy={busy}
      className="teacher-modal-dialog teacher-profile-dialog"
    >
      <div
        className="teacher-avatar-dialog"
        data-testid="teacher-avatar-dialog-body"
      >
        {discardPrompt && (
          <div
            className="teacher-profile-discard"
            role="alert"
            data-testid="teacher-avatar-discard-banner"
          >
            <strong>Discard unsaved changes?</strong>
            <div className="teacher-profile-discard-actions">
              <button
                type="button"
                className="teacher-profile-btn teacher-profile-btn--compact"
                onClick={() => setDiscardPrompt(false)}
              >
                Keep editing
              </button>
              <button
                type="button"
                className="teacher-profile-btn teacher-profile-btn--danger teacher-profile-btn--compact"
                onClick={resetAndClose}
              >
                Discard changes
              </button>
            </div>
          </div>
        )}

        <div className="teacher-avatar-preview-wrap">
          <div className="teacher-avatar-preview">
            {displayUrl ? (
              <img src={displayUrl} alt="Profile photo preview" />
            ) : (
              <span aria-hidden="true">{initials}</span>
            )}
          </div>
          <p className="teacher-avatar-hint">
            JPEG, PNG, WebP, or GIF up to 5 MB. Cropped to 200x200 on save.
          </p>
        </div>

        <div className="teacher-avatar-controls">
          <label
            htmlFor={fileInputId}
            className="teacher-profile-btn teacher-avatar-file-label"
          >
            Choose image
          </label>
          <input
            ref={fileInputRef}
            id={fileInputId}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            className="teacher-avatar-file-input"
            aria-label="Choose profile photo"
            disabled={busy}
            onChange={(event) => void handleFileChange(event.target.files?.[0])}
          />
          {displayUrl && (
            <button
              type="button"
              className="teacher-profile-btn teacher-profile-btn--danger"
              disabled={busy}
              onClick={handleStageRemove}
            >
              Remove photo
            </button>
          )}
        </div>

        {error && (
          <p role="alert" className="teacher-profile-error">
            {error}
          </p>
        )}

        <div className="teacher-profile-dialog-actions">
          <button
            type="button"
            className="teacher-profile-btn"
            onClick={requestClose}
            disabled={busy}
          >
            Cancel
          </button>
          <button
            type="button"
            className="teacher-profile-btn teacher-profile-btn--primary"
            onClick={() => void handleSave()}
            disabled={busy || !dirty}
          >
            {busy ? 'Saving...' : 'Save photo'}
          </button>
        </div>
      </div>
    </NativeDialog>
  );
}
