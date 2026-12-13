import React from 'react';
import { ReadingV2MasterEditModal } from '../../components/reading-v2/master/ReadingV2MasterEditModal';
import { ListeningV2MasterEditModal } from '../../components/listening-v2/master/ListeningV2MasterEditModal';

export function MaterialsReadingMasterEditor({
  editor,
  teacherId,
  replacementPassages,
  onClose,
  onOpenPassageStudio,
  onClonePassage,
  onRepairWithExisting,
  onRemoveBrokenRef,
  onRemakeBrokenRef,
  onRestoreBrokenSource,
  onSaveDraft,
  onPublish,
}) {
  return (
    <ReadingV2MasterEditModal
      open={editor.open}
      mode={editor.mode}
      master={editor.master}
      currentTeacherId={teacherId}
      brokenRefSummary={editor.master?.brokenRefSummary || (
        editor.master?.hasBrokenRefs
          ? {
              hasBrokenRefs: true,
              brokenRefCount: editor.master?.brokenRefCount || 0,
              brokenRefReasons: editor.master?.brokenRefReasons || [],
              brokenRefs: editor.master?.brokenRefs || [],
            }
          : null
      )}
      replacementPassages={replacementPassages}
      onClose={onClose}
      onOpenPassageStudio={onOpenPassageStudio}
      onClonePassage={onClonePassage}
      onRepairWithExisting={onRepairWithExisting}
      onRemoveBrokenRef={onRemoveBrokenRef}
      onRemakeBrokenRef={onRemakeBrokenRef}
      onRestoreBrokenSource={onRestoreBrokenSource}
      onSaveDraft={onSaveDraft}
      onPublish={onPublish}
    />
  );
}

export function MaterialsListeningMasterEditor({ editor, teacherId, trackAction }) {
  return (
    <ListeningV2MasterEditModal
      open={editor.open}
      currentTeacherId={teacherId}
      master={editor.master}
      selectableParts={editor.selectableParts}
      selectablePartsLoading={editor.selectablePartsLoading}
      operation={editor.operation}
      onClose={editor.handleClose}
      onRetryLoad={editor.openListeningV2MasterModal}
      onSaveDraft={editor.handleSaveDraft}
      onPublish={editor.handlePublish}
      onRebase={editor.handleRebase}
      onRefreshVersionStatus={editor.handleRefreshVersionStatus}
      onOpenPartStudio={editor.handleOpenPartStudio}
      onClonePart={editor.handleClonePart}
      onRestorePart={editor.handleRestorePart}
      onReadPart={editor.handleReadPart}
      trackAction={trackAction}
    />
  );
}
