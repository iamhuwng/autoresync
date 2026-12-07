import { useEffect, useRef, useState } from 'react';
import { FEATURE_IDS } from '../../../config/featureRegistry';
import { useFeatureTracking } from '../../../hooks/useFeatureTracking';
import { linkMaterialToModule } from '../../../services/materialLinkManager';
import type { MaterialSummary } from '../../../services/materialCatalog/materialSummaryPort.service';
import { toast } from '../../modern';
import ListeningPartsPanel from './ListeningPartsPanel';

export function ListeningPartCoursePicker({ ownerId, courseId, moduleId, close, onLinked }: {
  ownerId: string; courseId: string; moduleId: string; close: () => void; onLinked: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [saving, setSaving] = useState(false);
  const { trackAction } = useFeatureTracking(FEATURE_IDS.courses);
  useEffect(() => { dialog.current?.showModal(); }, []);

  async function add(row: MaterialSummary) {
    if (!row.sourceSnapshotVersionId || saving) return;
    setSaving(true);
    try {
      await linkMaterialToModule(courseId, moduleId, row.materialId, {
        snapshotVersionId: row.sourceSnapshotVersionId,
        titleSnapshot: row.title,
        materialKind: 'listening-v2-part',
        publicAudioEligible: row.visibility === 'public',
      });
      trackAction('addCourseListeningPart', {
        courseId, moduleId, materialId: row.materialId, versionId: row.sourceSnapshotVersionId,
      });
      toast.success('Listening Part added to module.');
      onLinked();
      close();
    } catch {
      toast.error('Could not add the Listening Part.');
      setSaving(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      onClose={close}
      aria-labelledby="listening-part-course-title"
      className="m-auto max-h-[85vh] w-full max-w-3xl rounded-lg border border-slate-200 bg-white p-6 shadow-xl backdrop:bg-black/40"
    >
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 id="listening-part-course-title" className="text-lg font-semibold text-slate-900">
          Add a Listening Part
        </h2>
        <button
          type="button"
          onClick={close}
          className="rounded border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          Cancel
        </button>
      </div>
      <fieldset disabled={saving} className="border-0 p-0">
        <ListeningPartsPanel ownerId={ownerId} onSelect={(row) => { void add(row); }} />
      </fieldset>
    </dialog>
  );
}
