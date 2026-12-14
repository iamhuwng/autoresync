import { CourseDialogFeedback } from './CourseDialogFeedback';
import { useFeatureTracking } from '../../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../../config/featureRegistry';
import React, { useEffect, useState } from 'react';
import { NativeDialog } from '../assignment/NativeDialog';
import { createModule, updateModule } from '../../services/courseManager';
import { toast } from '../modern/ToastNotification';
import type { Module } from '../../types/course.types';
import './CourseSubsurfaces.css';

interface ModuleEditorProps {
  opened: boolean;
  onClose: () => void;
  module?: Module;
  courseId: string;
  onSuccess: () => void;
}
export const ModuleEditor = ({ opened, onClose, module, courseId, onSuccess }: ModuleEditorProps) => {
  const { trackAction } = useFeatureTracking(FEATURE_IDS.courses, { trackPageView: false });
  const [name, setName] = useState('');
  const [accessType, setAccessType] = useState<'open' | 'sequential'>('open');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setName(module?.name || '');
    setAccessType(module?.accessType || 'open');
  }, [module, opened]);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      toast.error('Module name is required.');
      return;
    }
    setBusy(true);
    try {
      const data = { name: name.trim(), accessType };
      trackAction(module ? 'editModule' : 'createModule');
      const result = module ? await updateModule(module.id, data) : await createModule(courseId, data);
      if (!result.success) throw new Error(result.error || 'Could not save module.');
      toast.success(module ? 'Module updated successfully.' : 'Module created successfully.');
      onClose();
      onSuccess();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save module.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <NativeDialog
      opened={opened}
      onClose={onClose}
      title={module ? 'Edit Module' : 'Create Module'}
      busy={busy}
      className="teacher-modal-dialog"
    >
      <CourseDialogFeedback />
      <form onSubmit={submit} className="course-subsurface">
        <label>
          Module Name
          <input
            className="course-subsurface__input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Introduction"
          />
        </label>
        <label>
          Access Type
          <select
            className="course-subsurface__select"
            value={accessType}
            onChange={(e) => setAccessType(e.target.value as 'open' | 'sequential')}
          >
            <option value="open">Open</option>
            <option value="sequential">Sequential (Must complete previous modules)</option>
          </select>
        </label>
        <div className="teacher-confirm-dialog__actions">
          <button
            type="button"
            disabled={busy}
            className="teacher-confirm-dialog__btn"
            onClick={onClose}
          >
            Cancel
          </button>
          <button className="teacher-confirm-dialog__btn is-primary" disabled={busy}>
            {module ? 'Update' : 'Create'}
          </button>
        </div>
      </form>
    </NativeDialog>
  );
};
