import React, { useState } from 'react';
import { IconAlertTriangle, IconBook2, IconClipboard, IconPlayerPlay } from '@tabler/icons-react';
import { doc, collection, setDoc } from 'firebase/firestore';
import { NativeDialog } from './assignment/NativeDialog';
import { firestore as db } from '../services/firebase';
import { TeacherDialogToastHost } from './teacher-ui/TeacherDialogToastHost';
import './teacher-ui/TeacherMaterialsModals.css';

// Shared Firestore save logic for both launch actions
async function saveLinkedTestReference(userId, test) {
  try {
    const linkedRef = doc(collection(db, `users/${userId}/thcs_linked_tests`));
    await setDoc(linkedRef, {
      id: linkedRef.id,
      testId: test.id,
      linkedFrom: test.ownerId || test.createdBy,
      originalTestId: test.id,
      isLinkedReference: true,
      linkedAt: Date.now(),
      testTitle: test.metadata?.title || 'Untitled',
      testMetadata: {
        gradeLevel: test.metadata?.gradeLevel || 9,
        examType: test.metadata?.examType || '',
        duration: test.metadata?.duration || 45,
        questionCount: test.questionCount || 0,
      },
    });
  } catch (err) {
    console.error('Failed to save linked test:', err);
  }
}

const UseAsIsModal = ({ test, opened, onClose, onStartLiveSession, onAssignHomework, userId }) => {
  const [saving, setSaving] = useState(false);
  if (!test) return null;

  const saveAndContinue = async (onContinue) => {
    if (saving) return;
    setSaving(true);
    try {
      await saveLinkedTestReference(userId, test);
      onContinue(test);
    } finally {
      setSaving(false);
    }
  };

  return (
    <NativeDialog
      opened={opened}
      onClose={onClose}
      title="Use Test As-Is"
      busy={saving}
      className="tm-modal tm-modal--sm"
    >
      <TeacherDialogToastHost active={opened} />
      <div className="tm-decision-inbox">
        <div className="tm-decision-inbox__head">
          <div>
            <h2 className="tm-branch-node__title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <IconBook2 size={18} aria-hidden="true" />
              <span>{test.metadata?.title || 'Untitled THCS Test'}</span>
            </h2>
            <p className="tm-muted" style={{ marginTop: 4 }}>
              Grade {test.metadata?.gradeLevel} &middot; {test.metadata?.examType || 'Exam'} &middot;{' '}
              {test.metadata?.duration || 45} min &middot; {test.questionCount || 0} questions
            </p>
          </div>
          <span className="tm-pill tm-pill--warm">Read-only</span>
        </div>

        <div className="tm-decision-inbox__body">
          <div className="tm-callout tm-callout--warm">
            <IconAlertTriangle size={17} aria-hidden="true" style={{ flex: '0 0 auto', marginTop: 2 }} />
            <span>
              This test will be used as-is. You cannot modify it. The original teacher retains ownership.
            </span>
          </div>

          <div className="tm-decision-inbox__actions">
            <button
              type="button"
              className="tm-btn tm-btn--primary"
              disabled={saving}
              onClick={() => saveAndContinue(onStartLiveSession)}
            >
              <IconPlayerPlay size={16} aria-hidden="true" />
              <span>Start Live Session</span>
            </button>
            <button
              type="button"
              className="tm-btn"
              disabled={saving}
              onClick={() => saveAndContinue(onAssignHomework)}
            >
              <IconClipboard size={16} aria-hidden="true" />
              <span>Assign as Homework</span>
            </button>
          </div>
        </div>
      </div>
    </NativeDialog>
  );
};

export default UseAsIsModal;
