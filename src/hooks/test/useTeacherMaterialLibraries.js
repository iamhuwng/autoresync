import { toast } from '../../components/modern';
import { useCallback, useEffect, useRef, useState } from 'react';
import { listTeacherBooksPage } from '../../services/materialCatalog/materialBooks.service';
import { listTeacherReadingPassagesPage } from '../../services/reading-v2/readingV2PassageLibrary.service';
import { getTeacherMaterialsDiagnosticTime, getTeacherMaterialsElapsedMs, logTeacherMaterialsDiagnostic } from '../../utils/teacherMaterialsDiagnostics';
import {
  isTeacherMaterialsVisualFixturesEnabled,
  listTeacherMaterialsFixtureBooks,
  listTeacherMaterialsFixtureReadingPassages,
} from '../../pages/teacherMaterialsVisualFixtures';

const safeListDiagnostic = ({ scope, rows, durationMs, searchTerm, activeTestTypeId }) => ({
  scope,
  count: rows.length,
  durationMs,
  searchActive: String(searchTerm || '').trim().length > 0,
  testTypeFilterActive: Boolean(activeTestTypeId),
});

export function useTeacherReadingPassages({ ownerId, active, enabled, searchTerm, activeTestTypeId, testTypeConfigs }) {
  const [readingPassageScope, setReadingPassageScope] = useState('private');
  const [readingPassageRows, setReadingPassageRows] = useState([]);
  const [readingPassageLoading, setReadingPassageLoading] = useState(false);
  const [readingPassageError, setReadingPassageError] = useState(null);
  const [readingCursor, setReadingCursor] = useState(null);
  const [readingHasMore, setReadingHasMore] = useState(false);
  const [readingHasLoadedMore, setReadingHasLoadedMore] = useState(false);
  const [readingLoadingMore, setReadingLoadingMore] = useState(false);
  const [readingPageRequest, setReadingPageRequest] = useState(null);
  const [readingListVersion, setReadingListVersion] = useState(0);
  const firstReadingPage = useRef(null);
  const lastReadingBaseKey = useRef(null);
  const readingQueryKey = JSON.stringify([ownerId, readingPassageScope, activeTestTypeId, searchTerm, readingListVersion]);
  if (readingPageRequest && (!active || readingPageRequest.key !== readingQueryKey)) {
    setReadingPageRequest(null);
  }
  const requestedReadingCursor = readingPageRequest?.key === readingQueryKey ? readingPageRequest.cursor : null;
  const pageAttempt = readingPageRequest?.attempt;

  useEffect(() => {
    if (!active) {
      lastReadingBaseKey.current = null;
      return undefined;
    }

    if (!enabled) {
      lastReadingBaseKey.current = null;
      setReadingPassageRows([]);
      return undefined;
    }

    if (!ownerId) {
      lastReadingBaseKey.current = null;
      setReadingPassageRows([]);
      return undefined;
    }

    if (!requestedReadingCursor && lastReadingBaseKey.current === readingQueryKey) {
      return undefined;
    }
    if (!requestedReadingCursor) {
      lastReadingBaseKey.current = readingQueryKey;
    }

    let cancelled = false;
    const startedAt = getTeacherMaterialsDiagnosticTime();
    setReadingPassageLoading(!requestedReadingCursor);
    setReadingLoadingMore(Boolean(requestedReadingCursor));
    if (!requestedReadingCursor) {
      firstReadingPage.current = null;
      setReadingPassageRows([]);
      setReadingCursor(null);
      setReadingHasMore(false);
      setReadingHasLoadedMore(false);
    }
    setReadingPassageError(null);
    logTeacherMaterialsDiagnostic('reading_passage_list_requested', {
      scope: readingPassageScope,
      searchActive: searchTerm.trim().length > 0,
      testTypeFilterActive: Boolean(activeTestTypeId),
    });

    if (isTeacherMaterialsVisualFixturesEnabled()) {
      const rows = listTeacherMaterialsFixtureReadingPassages({
        teacherId: ownerId,
        scope: readingPassageScope,
        searchTerm,
        testTypeId: activeTestTypeId,
      });
      setReadingPassageRows(rows);
      setReadingPassageLoading(false);
      logTeacherMaterialsDiagnostic('reading_passage_list_succeeded', {
        ...safeListDiagnostic({
          scope: readingPassageScope,
          rows,
          durationMs: getTeacherMaterialsElapsedMs(startedAt),
          searchTerm,
          activeTestTypeId,
        }),
        source: 'visual-fixture',
      });
      return undefined;
    }

    listTeacherReadingPassagesPage({
      teacherId: ownerId,
      scope: readingPassageScope,
      searchTerm,
      testTypeId: activeTestTypeId,
      testTypeConfigs,
    }, requestedReadingCursor || undefined)
      .then(({ rows, cursor, hasMore }) => {
        if (!cancelled) {
          if (!requestedReadingCursor) {
            firstReadingPage.current = { key: readingQueryKey, rows, cursor, hasMore };
            setReadingHasLoadedMore(false);
          } else {
            setReadingHasLoadedMore(true);
          }
          setReadingPassageRows((current) => requestedReadingCursor
            ? [...current, ...rows.filter((row) => !current.some((item) => item.id === row.id))] : rows);
          setReadingCursor(cursor);
          setReadingHasMore(hasMore);
          logTeacherMaterialsDiagnostic('reading_passage_list_succeeded', safeListDiagnostic({
            scope: readingPassageScope,
            rows,
            durationMs: getTeacherMaterialsElapsedMs(startedAt),
            searchTerm,
            activeTestTypeId,
          }));
        }
      })
      .catch((error) => {
        if (!cancelled) {
          console.error('Failed to load Reading Passages:', error);
          if (requestedReadingCursor) {
            toast.error('Could not load more Reading Passages. Scroll down to retry.');
          } else {
            lastReadingBaseKey.current = null;
            setReadingPassageRows([]);
            setReadingCursor(null);
            setReadingHasMore(false);
            setReadingPassageError('Failed to load Reading Passages.');
          }
          logTeacherMaterialsDiagnostic('reading_passage_list_failed', {
            scope: readingPassageScope,
            durationMs: getTeacherMaterialsElapsedMs(startedAt),
            message: error instanceof Error ? error.message : String(error),
          });
        }
      })
      .finally(() => {
        if (!cancelled) {
          setReadingPassageLoading(false);
          setReadingLoadingMore(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    activeTestTypeId,
    active,
    readingPassageScope,
    searchTerm,
    enabled,
    testTypeConfigs,
    ownerId,
    requestedReadingCursor,
    pageAttempt,
    readingQueryKey,
  ]);

  const collapseReadingToFirstPage = useCallback(() => {
    const first = firstReadingPage.current;
    if (!first || first.key !== readingQueryKey) return;
    setReadingPageRequest(null);
    setReadingLoadingMore(false);
    setReadingHasLoadedMore(false);
    setReadingPassageRows((current) => {
      const currentById = new Map(current.map((item) => [item.id, item]));
      return first.rows.map((item) => currentById.get(item.id)).filter(Boolean);
    });
    setReadingCursor(first.cursor);
    setReadingHasMore(first.hasMore);
  }, [readingQueryKey]);

  return {
    readingPassageScope, readingPassageRows,
    readingPassageLoading: readingPassageLoading || (active && enabled && Boolean(ownerId) && lastReadingBaseKey.current !== readingQueryKey),
    readingPassageError: lastReadingBaseKey.current === readingQueryKey ? readingPassageError : null,
    readingHasMore, readingHasLoadedMore, readingLoadingMore, readingQueryKey,
    setReadingPassageScope, setReadingPassageRows,
    refreshReadingPassages: () => setReadingListVersion((version) => version + 1),
    collapseReadingToFirstPage,
    loadMoreReading: () => {
      if (readingHasMore && !readingLoadingMore && readingCursor) {
        setReadingLoadingMore(true);
        setReadingPageRequest((previous) => ({
          key: readingQueryKey, cursor: readingCursor, attempt: (previous?.attempt ?? 0) + 1,
        }));
      }
    },
  };
}

export function useTeacherBooks({ ownerId, active, enabled, searchTerm, activeTestTypeId, testTypeConfigs, materialBooksRepository }) {
  const [bookScope, setBookScope] = useState('private');
  const [bookRows, setBookRows] = useState([]);
  const [bookLoading, setBookLoading] = useState(false);
  const [bookError, setBookError] = useState(null);
  const [bookCursor, setBookCursor] = useState(null);
  const [bookHasMore, setBookHasMore] = useState(false);
  const [bookHasLoadedMore, setBookHasLoadedMore] = useState(false);
  const [bookLoadingMore, setBookLoadingMore] = useState(false);
  const [bookPageRequest, setBookPageRequest] = useState(null);
  const [bookListVersion, setBookListVersion] = useState(0);
  const firstBookPage = useRef(null);
  const lastBookBaseKey = useRef(null);
  const bookQueryKey = JSON.stringify([ownerId, bookScope, activeTestTypeId, searchTerm, bookListVersion]);
  if (bookPageRequest && (!active || bookPageRequest.key !== bookQueryKey)) {
    setBookPageRequest(null);
  }
  const requestedBookCursor = bookPageRequest?.key === bookQueryKey ? bookPageRequest.cursor : null;
  const pageAttempt = bookPageRequest?.attempt;
  const refreshBooks = useCallback(() => setBookListVersion((version) => version + 1), []);

  useEffect(() => {
    if (!active) {
      lastBookBaseKey.current = null;
      return undefined;
    }

    if (!enabled) {
      lastBookBaseKey.current = null;
      setBookRows([]);
      return undefined;
    }

    if (!ownerId) {
      lastBookBaseKey.current = null;
      setBookRows([]);
      return undefined;
    }

    if (!requestedBookCursor && lastBookBaseKey.current === bookQueryKey) {
      return undefined;
    }
    if (!requestedBookCursor) {
      lastBookBaseKey.current = bookQueryKey;
    }

    let cancelled = false;
    const startedAt = getTeacherMaterialsDiagnosticTime();
    setBookLoading(!requestedBookCursor);
    setBookLoadingMore(Boolean(requestedBookCursor));
    if (!requestedBookCursor) {
      firstBookPage.current = null;
      setBookRows([]);
      setBookCursor(null);
      setBookHasMore(false);
      setBookHasLoadedMore(false);
    }
    setBookError(null);
    logTeacherMaterialsDiagnostic('book_list_requested', {
      scope: bookScope,
      searchActive: searchTerm.trim().length > 0,
      testTypeFilterActive: Boolean(activeTestTypeId),
    });

    if (isTeacherMaterialsVisualFixturesEnabled()) {
      const rows = listTeacherMaterialsFixtureBooks({
        teacherId: ownerId,
        scope: bookScope,
        searchTerm,
        testTypeId: activeTestTypeId,
      });
      setBookRows(rows);
      setBookLoading(false);
      logTeacherMaterialsDiagnostic('book_list_succeeded', {
        ...safeListDiagnostic({
          scope: bookScope,
          rows,
          durationMs: getTeacherMaterialsElapsedMs(startedAt),
          searchTerm,
          activeTestTypeId,
        }),
        source: 'visual-fixture',
      });
      return undefined;
    }

    listTeacherBooksPage({
      teacherId: ownerId,
      scope: bookScope,
      searchTerm,
      testTypeId: activeTestTypeId,
      repository: materialBooksRepository,
      testTypeConfigs,
    }, requestedBookCursor || undefined)
      .then(({ rows, cursor, hasMore }) => {
        if (!cancelled) {
          if (!requestedBookCursor) {
            firstBookPage.current = { key: bookQueryKey, rows, cursor, hasMore };
            setBookHasLoadedMore(false);
          } else {
            setBookHasLoadedMore(true);
          }
          setBookRows((current) => requestedBookCursor
            ? [...current, ...rows.filter((row) => !current.some((item) => item.id === row.id))] : rows);
          setBookCursor(cursor);
          setBookHasMore(hasMore);
          logTeacherMaterialsDiagnostic('book_list_succeeded', safeListDiagnostic({
            scope: bookScope,
            rows,
            durationMs: getTeacherMaterialsElapsedMs(startedAt),
            searchTerm,
            activeTestTypeId,
          }));
        }
      })
      .catch((error) => {
        if (!cancelled) {
          console.error('Failed to load Books:', error);
          if (requestedBookCursor) {
            toast.error('Could not load more Books. Scroll down to retry.');
          } else {
            lastBookBaseKey.current = null;
            setBookRows([]);
            setBookCursor(null);
            setBookHasMore(false);
            setBookError('Failed to load Books.');
          }
          logTeacherMaterialsDiagnostic('book_list_failed', {
            scope: bookScope,
            durationMs: getTeacherMaterialsElapsedMs(startedAt),
            message: error instanceof Error ? error.message : String(error),
          });
        }
      })
      .finally(() => {
        if (!cancelled) {
          setBookLoading(false);
          setBookLoadingMore(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    activeTestTypeId,
    bookListVersion,
    bookScope,
    active,
    materialBooksRepository,
    searchTerm,
    enabled,
    testTypeConfigs,
    ownerId,
    requestedBookCursor,
    pageAttempt,
    bookQueryKey,
  ]);

  const collapseBookToFirstPage = useCallback(() => {
    const first = firstBookPage.current;
    if (!first || first.key !== bookQueryKey) return;
    setBookPageRequest(null);
    setBookLoadingMore(false);
    setBookHasLoadedMore(false);
    setBookRows((current) => {
      const currentById = new Map(current.map((item) => [item.id, item]));
      return first.rows.map((item) => currentById.get(item.id)).filter(Boolean);
    });
    setBookCursor(first.cursor);
    setBookHasMore(first.hasMore);
  }, [bookQueryKey]);

  return {
    bookScope, bookRows,
    bookLoading: bookLoading || (active && enabled && Boolean(ownerId) && lastBookBaseKey.current !== bookQueryKey),
    bookError: lastBookBaseKey.current === bookQueryKey ? bookError : null,
    bookHasMore, bookHasLoadedMore, bookLoadingMore, bookQueryKey,
    setBookScope, setBookRows,
    collapseBookToFirstPage,
    loadMoreBook: () => {
      if (bookHasMore && !bookLoadingMore && bookCursor) {
        setBookLoadingMore(true);
        setBookPageRequest((previous) => ({
          key: bookQueryKey, cursor: bookCursor, attempt: (previous?.attempt ?? 0) + 1,
        }));
      }
    },
    refreshBooks,
  };
}
