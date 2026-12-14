import { useFeatureTracking } from '../../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../../config/featureRegistry';
import { useState } from 'react';
import { toast } from '../modern/ToastNotification';
import type { ModuleSyncStatus } from '../../services/courseSyncService';
import { applySyncMaterials, dismissModuleSync } from '../../services/courseSyncService';
import './CourseSubsurfaces.css';
interface ModuleSyncBannerProps {
  copyCourseId: string;
  syncStatus: ModuleSyncStatus;
  onSyncComplete: () => void;
}
export const ModuleSyncBanner = (props: ModuleSyncBannerProps) => (
  <SyncForm
    key={JSON.stringify([
      props.copyCourseId,
      props.syncStatus.copyModuleId,
      props.syncStatus.pendingMaterials.map((row) => row.materialId),
    ])}
    {...props}
  />
);
const SyncForm = ({ copyCourseId, syncStatus, onSyncComplete }: ModuleSyncBannerProps) => {
  const { trackAction } = useFeatureTracking(FEATURE_IDS.courses, { trackPageView: false });
  const [selected, setSelected] = useState(
    () => new Set(syncStatus.pendingMaterials.map((m) => m.materialId)),
  );
  const [busy, setBusy] = useState(false);
  const all = selected.size === syncStatus.pendingMaterials.length;
  const toggleAll = () =>
    setSelected(all ? new Set() : new Set(syncStatus.pendingMaterials.map((m) => m.materialId)));
  const apply = async () => {
    if (!selected.size) return toast.error('Select at least one material to sync.');
    trackAction('syncMaterial');
    setBusy(true);
    try {
      const result = await applySyncMaterials(copyCourseId, syncStatus.copyModuleId, [...selected]);
      if (!result.success) throw new Error(result.error);
      toast.success(
        `${result.addedCount} material${result.addedCount === 1 ? '' : 's'} synced successfully.`,
      );
      onSyncComplete();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to sync materials.');
    } finally {
      setBusy(false);
    }
  };
  const dismiss = async () => {
    trackAction('dismissCourseSync');
    setBusy(true);
    try {
      const result = await dismissModuleSync(syncStatus.copyModuleId);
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
        {syncStatus.pendingMaterials.length} new material
        {syncStatus.pendingMaterials.length === 1 ? '' : 's'} available
      </strong>
      <label>
        <input
          disabled={busy}
          type="checkbox"
          checked={all}
          ref={(node) => {
            if (node) node.indeterminate = !all && selected.size > 0;
          }}
          onChange={toggleAll}
        />{' '}
        Select all
      </label>
      {syncStatus.pendingMaterials.map((material) => (
        <label key={material.materialId}>
          <input
            disabled={busy}
            type="checkbox"
            checked={selected.has(material.materialId)}
            onChange={() =>
              setSelected((prev) => {
                const next = new Set(prev);
                if (next.has(material.materialId)) next.delete(material.materialId);
                else next.add(material.materialId);
                return next;
              })
            }
          />{' '}
          {material.title}
        </label>
      ))}
      <button
        type="button"
        className="course-subsurface__button is-primary"
        disabled={busy || !selected.size}
        onClick={apply}
      >
        Sync selected
      </button>
      <button type="button" className="course-subsurface__button" disabled={busy} onClick={dismiss}>
        Dismiss
      </button>
    </div>
  );
};
