import React, { useState } from 'react';
import { NativeDialog } from './assignment/NativeDialog';
import { Button } from './modern/Button';
import { doc, collection, setDoc } from 'firebase/firestore';
import { firestore as db } from '../services/firebase';

// CRITICAL DEDUP: Shared Firestore save logic for both button handlers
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
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        <div style={{
          padding: '0.75rem 1rem',
          background: 'rgba(139, 92, 246, 0.06)',
          borderRadius: '0.75rem',
          border: '1px solid rgba(139, 92, 246, 0.15)',
        }}>
          <div style={{ fontWeight: 700, fontSize: '1rem', color: '#1e293b', marginBottom: '0.25rem' }}>
            {test.metadata?.title || 'Untitled THCS Test'}
          </div>
          <div style={{ fontSize: '0.8125rem', color: '#64748b' }}>
            Grade {test.metadata?.gradeLevel} | {test.metadata?.examType || 'Exam'} | {test.metadata?.duration || 45} min | {test.questionCount || 0} questions
          </div>
        </div>

        <div style={{
          padding: '0.625rem 0.875rem',
          background: 'rgba(245, 158, 11, 0.08)',
          borderRadius: '0.5rem',
          fontSize: '0.8125rem',
          color: '#92400e',
          lineHeight: 1.5,
        }}>
          ⚠️ This test will be used as-is. You cannot modify it. The original teacher retains ownership.
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', marginTop: '0.25rem' }}>
          <Button
            variant="primary"
            disabled={saving}
            onClick={() => saveAndContinue(onStartLiveSession)}
            style={{ width: '100%', justifyContent: 'center' }}
          >
            🎯 Start Live Session
          </Button>
          <Button
            variant="glass"
            disabled={saving}
            onClick={() => saveAndContinue(onAssignHomework)}
            style={{ width: '100%', justifyContent: 'center', color: '#7c3aed' }}
          >
            📋 Assign as Homework
          </Button>
        </div>
      </div>
    </NativeDialog>
  );
};

export default UseAsIsModal;
