import { useFeatureTracking } from '../../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../../config/featureRegistry';
import { useState } from 'react';
import { toast } from '../modern/ToastNotification';
import type { NewModuleInfo } from '../../services/courseSyncService';
import { applySyncNewModule, dismissNewModulesSync } from '../../services/courseSyncService';
import './CourseSubsurfaces.css';
interface NewModuleSyncBannerProps {
  copyCourseId: string;
  newModules: NewModuleInfo[];
  onSyncComplete: () => void;
}
export const NewModuleSyncBanner = (props: NewModuleSyncBannerProps) => (
  <SyncForm
    key={JSON.stringify([props.copyCourseId, props.newModules.map((row) => row.originalModuleId)])}
    {...props}
  />
);
const SyncForm = ({ copyCourseId, newModules, onSyncComplete }: NewModuleSyncBannerProps) => {
  const { trackAction } = useFeatureTracking(FEATURE_IDS.courses, { trackPageView: false });
  const [selected, setSelected] = useState(() => new Set(newModules.map((m) => m.originalModuleId)));
  const [busy, setBusy] = useState(false);
  const all = selected.size === newModules.length;
  if (!newModules.length) return null;
  const apply = async () => {
    if (!selected.size) return toast.error('Select at least one module to add.');
    trackAction('syncMaterial');
    setBusy(true);
    try {
      let added = 0;
      for (const id of selected) {
        const result = await applySyncNewModule(copyCourseId, id);
        if (result.success) added++;
      }
      if (added && added < selected.size)
        toast.warning(String(selected.size - added) + ' modules failed to sync.');
      if (!added) throw new Error('Failed to add new modules.');
      toast.success(`${added} module${added === 1 ? '' : 's'} added successfully.`);
      onSyncComplete();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to add new modules.');
    } finally {
      setBusy(false);
    }
  };
  const dismiss = async () => {
    trackAction('dismissCourseSync');
    setBusy(true);
    try {
      const result = await dismissNewModulesSync(copyCourseId);
      if (!result.success) throw new Error(result.error || 'Failed to dismiss.');
      toast.info('Sync dismissed.');
      onSyncComplete();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to dismiss.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="course-subsurface course-panel">
      <strong>
        {newModules.length} new module{newModules.length === 1 ? '' : 's'} available
      </strong>
      <label>
        <input
          disabled={busy}
          type="checkbox"
          checked={all}
          ref={(node) => {
            if (node) node.indeterminate = !all && selected.size > 0;
          }}
          onChange={() =>
            setSelected(all ? new Set() : new Set(newModules.map((m) => m.originalModuleId)))
          }
        />
        Select all
      </label>
      {newModules.map((mod) => (
        <label key={mod.originalModuleId}>
          <input
            disabled={busy}
            type="checkbox"
            checked={selected.has(mod.originalModuleId)}
            onChange={() =>
              setSelected((prev) => {
                const next = new Set(prev);
                if (next.has(mod.originalModuleId)) next.delete(mod.originalModuleId);
                else next.add(mod.originalModuleId);
                return next;
              })
            }
          />{' '}
          {mod.name} ({mod.materialCount} materials)
        </label>
      ))}
      <button
        type="button"
        className="course-subsurface__button is-primary"
        disabled={busy || !selected.size}
        onClick={apply}
      >
        Add selected
      </button>
      <button type="button" className="course-subsurface__button" disabled={busy} onClick={dismiss}>
        Dismiss
      </button>
    </div>
  );
};
