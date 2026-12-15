import React, { useEffect, useMemo, useState } from 'react';
import { NativeDialog } from '../assignment/NativeDialog';
import { Button } from '../modern';
import type { QuestionResult } from '../../types/results.types';

interface ReMarkingModalProps {
  isOpen: boolean;
  onClose: () => void;
  studentName: string;
  questions: { questionNumber: number; maxScore: number; text?: string }[];
  results: QuestionResult[];
  onSave: (questionNumber: number, newScore: number, reason: string) => Promise<void>;
}

export const ReMarkingModal: React.FC<ReMarkingModalProps> = ({ isOpen, onClose, studentName, questions, results, onSave }) => {
  const [selectedQNum, setSelectedQNum] = useState('');
  const [newScore, setNewScore] = useState<number | ''>('');
  const [reason, setReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selectedQuestion = useMemo(() => questions.find((q) => q.questionNumber === Number(selectedQNum)), [questions, selectedQNum]);
  const currentResult = useMemo(() => results.find((result) => result.questionNumber === Number(selectedQNum)), [results, selectedQNum]);
  useEffect(() => {
    if (!isOpen) return;
    setSelectedQNum(''); setNewScore(''); setReason(''); setError(null);
  }, [isOpen, studentName]);
  useEffect(() => { if (currentResult) setNewScore(currentResult.score); }, [currentResult]);
  const handleSave = async () => {
    if (!selectedQNum || newScore === '' || !reason.trim()) { setError('Select a question, enter a score, and provide a reason.'); return; }
    setIsSubmitting(true); setError(null);
    try { await onSave(Number(selectedQNum), Number(newScore), reason.trim()); onClose(); }
    catch { setError('Failed to save re-mark. Please try again.'); }
    finally { setIsSubmitting(false); }
  };
  return (
    <NativeDialog opened={isOpen} onClose={onClose} title={`Re-mark result: ${studentName}`} busy={isSubmitting} size="md">
      <div style={{ display: 'grid', gap: '1rem' }}>
        <label>Question<select value={selectedQNum} onChange={(event) => setSelectedQNum(event.target.value)} style={{ display: 'block', width: '100%', minHeight: 44, marginTop: 4 }}><option value="">Choose a question</option>{questions.map((question) => <option key={question.questionNumber} value={question.questionNumber}>Q{question.questionNumber} (max {question.maxScore})</option>)}</select></label>
        {selectedQuestion && currentResult && <div style={{ padding: '0.75rem', background: 'var(--teacher-surface-muted, #f5f1e8)', border: '1px solid var(--teacher-border, #d8d0c2)' }}><strong>Current score {currentResult.score} / {selectedQuestion.maxScore}</strong><p style={{ margin: '0.5rem 0 0' }}>{typeof currentResult.studentAnswer === 'object' ? JSON.stringify(currentResult.studentAnswer) : String(currentResult.studentAnswer || '(No answer)')}</p></div>}
        <label>New score<input type="number" min={0} max={selectedQuestion?.maxScore} value={newScore} disabled={!selectedQuestion} onChange={(event) => setNewScore(event.target.value === '' ? '' : Number(event.target.value))} style={{ display: 'block', width: '100%', minHeight: 44, marginTop: 4 }} /></label>
        <label>Reason for change<textarea value={reason} disabled={!selectedQuestion} onChange={(event) => setReason(event.target.value)} rows={3} style={{ display: 'block', width: '100%', marginTop: 4 }} /></label>
        {error && <p role="alert" style={{ color: '#9f2d20', margin: 0 }}>{error}</p>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}><Button variant="secondary" onClick={onClose} disabled={isSubmitting}>Cancel</Button><Button variant="primary" onClick={() => void handleSave()} disabled={!selectedQuestion || isSubmitting}>{isSubmitting ? 'Saving…' : 'Update score'}</Button></div>
      </div>
    </NativeDialog>
  );
};
