import React, { Suspense, useCallback, useState } from 'react';
import { lazyWithRetry } from '../../utils/lazyWithRetry.ts';

const TestEditor = lazyWithRetry(() => import('../../components/TestEditor.tsx'));
const TestCreationModal = lazyWithRetry(() => import('../../components/test-creation/TestCreationModal'));
const THCSTestEditorModal = lazyWithRetry(() => import('../../components/thcs-editor/THCSTestEditorModal'));
const WritingTestEditModal = lazyWithRetry(() => import('../../components/writing/WritingTestEditModal'));

const overlayFallbackStyle = {
  position: 'fixed',
  inset: 0,
  zIndex: 2200,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '1.5rem',
  background: 'rgba(15, 23, 42, 0.55)',
  backdropFilter: 'blur(8px)',
};

const overlayCardStyle = {
  width: 'min(420px, 100%)',
  padding: '1.5rem',
  borderRadius: '1.25rem',
  background: 'rgba(255, 255, 255, 0.98)',
  border: '1px solid rgba(226, 232, 240, 0.9)',
  boxShadow: '0 24px 70px rgba(15,23,42,0.28)',
  textAlign: 'center',
  color: '#334155',
  fontWeight: 600,
};

function OverlayLoader({ label }) {
  return (
    <div style={overlayFallbackStyle}>
      <div style={overlayCardStyle}>
        {label}
      </div>
    </div>
  );
}

export function MaterialsAssessmentEditors({
  editor,
  creationOpen,
  onCloseEditor,
  onCloseCreation,
  onCreationAction,
  onCreateFromPassages,
  readingV2AutoPipelineLane,
}) {
  return (
    <>
      {editor?.kind === 'ielts' && (
        <Suspense fallback={<OverlayLoader label="Loading IELTS editor..." />}>
          <TestEditor
            show
            handleClose={onCloseEditor}
            test={editor.test}
          />
        </Suspense>
      )}

      {editor?.kind === 'thcs' && (
        <Suspense fallback={<OverlayLoader label="Loading THCS editor..." />}>
          <THCSTestEditorModal
            show
            handleClose={onCloseEditor}
            test={editor.test}
          />
        </Suspense>
      )}

      {creationOpen && (
        <Suspense fallback={<OverlayLoader label="Loading test creation..." />}>
          <TestCreationModal
            opened={creationOpen}
            onClose={onCloseCreation}
            onAction={onCreationAction}
            onCreateReadingV2FromExistingPassages={onCreateFromPassages}
            readingV2AutoPipelineLane={readingV2AutoPipelineLane}
          />
        </Suspense>
      )}
    </>
  );
}

function MaterialsWritingDraftEditor({ draft, onClose, onSaved, onPublished }) {
  if (!draft) return null;

  return (
    <Suspense fallback={<OverlayLoader label="Loading writing editor..." />}>
      <WritingTestEditModal
        draft={draft}
        isOpen={Boolean(draft)}
        onClose={onClose}
        onSaved={onSaved}
        onPublished={onPublished}
      />
    </Suspense>
  );
}

export function useMaterialsWritingDraftEditor({ refreshDrafts, refreshTests, trackAction }) {
  const [editingWritingDraft, setEditingWritingDraft] = useState(null);

  const openWritingDraftEditor = useCallback((draft, source) => {
    trackAction('editTest', {
      source,
      skill: 'writing',
      draftId: draft?.id || null,
      publishedTestId: draft?.publishedTestId || null,
      status: draft?.status || null,
    });
    setEditingWritingDraft(draft);
  }, [trackAction]);

  const closeWritingDraftEditor = useCallback(() => {
    setEditingWritingDraft(null);
  }, []);

  return {
    openWritingDraftEditor,
    overlay: (
      <MaterialsWritingDraftEditor
        draft={editingWritingDraft}
        onClose={closeWritingDraftEditor}
        onSaved={() => { void refreshDrafts(); }}
        onPublished={() => {
          void refreshDrafts();
          void refreshTests();
        }}
      />
    ),
  };
}
