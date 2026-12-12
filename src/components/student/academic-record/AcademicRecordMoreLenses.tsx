import type { Ref } from 'react';
import type { AcademicRecordBookResultRow } from '@/services/academicRecordBookResults.service';
import type { EnhancedTestResultRecord } from '@/types/results.types';
import { AcademicRecordMonthRows, AcademicRecordPaper, AcademicRecordSplit } from './AcademicRecordPaper';
import { buildMonthGroupedHistoryItems, groupAcademicActivitiesByBook, isAcademicBookPending } from './academicRecordSelectors';

export type AcademicBookStatus = 'all' | 'graded' | 'pending';

export function AcademicRecordCourseLens({
  results, onOpenResult, selectedCourse, onSelectCourse, sheetRef, selectedId,
}: {
  readonly results: readonly EnhancedTestResultRecord[];
  readonly onOpenResult: (resultId: string) => void;
  readonly selectedCourse: string;
  readonly onSelectCourse: (key: string) => void;
  readonly sheetRef: Ref<HTMLDivElement>;
  readonly selectedId: string | null;
}) {
  const courses = new Map<string, { key: string; label: string; rows: EnhancedTestResultRecord[] }>();
  for (const result of results) {
    const rawName = result.courseName?.trim() || '';
    const isUncategorized = !result.courseId && (!rawName || /^independent\b/i.test(rawName) || /^uncategorized$/i.test(rawName));
    const key = isUncategorized ? '__uncategorized__' : (result.courseId || rawName);
    const label = isUncategorized ? 'Independent & Uncategorized' : (rawName || 'Unnamed course');
    const course = courses.get(key);
    if (course) course.rows.push(result);
    else courses.set(key, { key, label, rows: [result] });
  }
  const course = courses.get(selectedCourse) ?? courses.values().next().value;
  const groups = buildMonthGroupedHistoryItems({ results: course?.rows ?? [], bookRows: [], track: 'all', skill: 'all' });
  return (
    <AcademicRecordSplit label="Course filters" filters={
      <>
      <p className="student-rec__anchor-label">Courses</p>
      <div className="student-rec__folders student-rec__filter-strip" role="group" aria-label="Select a course">
        {[...courses.values()].map(({ key, label, rows }) => (
          <button type="button" key={key} aria-pressed={course?.key === key} aria-label={`${label}, ${rows.length} ${rows.length === 1 ? 'result' : 'results'}`} className="student-rec__folder" onClick={() => onSelectCourse(key)}>
            <span>{label}</span><small>{rows.length}</small>
          </button>
        ))}
      </div>
      </>
    }>
      <AcademicRecordPaper title={course?.label ?? 'By course'} count={course?.rows.length ?? 0} sheetRef={sheetRef}>
        <AcademicRecordMonthRows groups={groups} prefix="course" selectedId={selectedId}
          onOpen={(entry) => { if (entry.kind === 'assessment') onOpenResult(entry.resultId); }}
          emptyTitle="No course results yet" emptyMessage="Assessments linked to your courses will appear grouped here." />
      </AcademicRecordPaper>
    </AcademicRecordSplit>
  );
}

const BOOK_STATUSES = [
  { key: 'all', label: 'All statuses' },
  { key: 'graded', label: 'Graded' },
  { key: 'pending', label: 'Awaiting grading' },
] as const;

export function AcademicRecordBooksLens({
  bookActivityResults, onOpenBookActivity, selectedBook, onSelectBook, status, onSelectStatus, sheetRef,
}: {
  readonly bookActivityResults: readonly AcademicRecordBookResultRow[];
  readonly onOpenBookActivity: (row: AcademicRecordBookResultRow) => void;
  readonly selectedBook: string;
  readonly onSelectBook: (key: string) => void;
  readonly status: AcademicBookStatus;
  readonly onSelectStatus: (status: AcademicBookStatus) => void;
  readonly sheetRef: Ref<HTMLDivElement>;
}) {
  const books = groupAcademicActivitiesByBook(bookActivityResults);
  const book = books.find(({ key }) => key === selectedBook);
  const rows = (book?.rows ?? bookActivityResults).filter((row) => {
    if (status === 'all') return true;
    const pending = isAcademicBookPending(row);
    return status === 'pending' ? pending : !pending && (row.gradingState === 'scored' || Boolean(row.scoreLabel));
  });
  const groups = buildMonthGroupedHistoryItems({ results: [], bookRows: rows, track: 'books', skill: 'all' });
  return (
    <AcademicRecordSplit label="Book activity filters" filters={
      <div className="student-rec__book-controls">
        <p className="student-rec__anchor-label">Your shelf</p>
        <div className="student-rec__bookcase student-rec__filter-strip" role="group" aria-label="Filter by book">
          <button type="button" aria-pressed={!book} data-all="true" onClick={() => onSelectBook('')} className="student-rec__book-filter">
            <span>All books</span>
            <small>{bookActivityResults.length}</small>
          </button>
          {books.map(({ key, label, rows: activities }) => (
            <button type="button" key={key} aria-pressed={book?.key === key} aria-label={`${label}, ${activities.length} ${activities.length === 1 ? 'activity' : 'activities'}`} onClick={() => onSelectBook(key)} className="student-rec__book-filter" title={label}>
              <span>{label}</span><small>{activities.length}</small>
            </button>
          ))}
        </div>
        <div className="student-rec__chip-row student-rec__filter-strip" role="group" aria-label="Filter book activities by status">
          {BOOK_STATUSES.map(({ key, label }) => (
            <button type="button" key={key} aria-pressed={status === key} data-tone={key === 'pending' ? 'pending' : undefined} className="student-rec__filter-chip" onClick={() => onSelectStatus(key)}>{label}</button>
          ))}
        </div>
      </div>
    }>
      <AcademicRecordPaper title={book?.label ?? 'Book activity results'} count={rows.length} sheetRef={sheetRef}>
        <AcademicRecordMonthRows groups={groups} prefix="books"
          onOpen={(entry) => { if (entry.kind === 'book') onOpenBookActivity(entry.bookRow); }}
          emptyTitle="No book activity results yet" emptyMessage="Submitted Book homework activities matching these filters will appear here." />
      </AcademicRecordPaper>
    </AcademicRecordSplit>
  );
}
