import type { WritingSubmission } from '../../types/ielts-writing.types';
import { NativeDialog } from '../assignment/NativeDialog';
import WritingTeacherResultSurface from './WritingTeacherResultSurface';
import { buildWritingResultSurfaceData, type WritingResultViewerMode } from './writingResultSurface';

interface WritingResultDetailModalProps {
  submission: WritingSubmission;
  onClose: () => void;
  onEditGrades?: () => void;
  viewerMode?: Exclude<WritingResultViewerMode, 'student'>;
}

export default function WritingResultDetailModal({
  submission,
  onClose,
  onEditGrades,
  viewerMode = onEditGrades ? 'teacher-actionable' : 'teacher-read-only',
}: WritingResultDetailModalProps) {
  const data = buildWritingResultSurfaceData(submission, {
    viewerMode,
    canRevealPublishedData: true,
  });

  return (
    <NativeDialog opened onClose={onClose} title={`Writing result: ${submission.studentName || 'Student'}`} className="sr-writing">
      <WritingTeacherResultSurface
        data={data}
        submission={submission}
        onOpenGrading={data.phase === 'pending-review' ? onEditGrades : undefined}
        onReopen={data.phase === 'published' ? onEditGrades : undefined}
      />
    </NativeDialog>
  );
}
