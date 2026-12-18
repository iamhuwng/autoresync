import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StudentLayout } from '../components/layout/StudentLayout';
import { StudentSectionState } from '../components/student/ui';
import {
  LibraryBookCard,
  LibraryMaterialPreviewOverlay,
  buildPublicBookLaunchTarget,
} from '../components/student/library';
import { useAuth } from '../hooks/useAuth';
import { useNavigation } from '../hooks/useNavigation';
import { useFeatureTracking } from '../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../config/featureRegistry';
import { useScreenSize } from '../core/platform';
import {
  clearStudentMaterialSearchCache,
  isAccessRevokedError,
  loadAuthorizedStudentCatalogue,
  searchAuthorizedMaterials,
  type StudentMaterialSearchItem,
} from '../services/studentMaterialSearch.service';
import '../components/student/library/studentLibrary.css';

/**
 * Shared `/student/library/books` All Books catalogue page (PRD 0064 LB-8, LB-9).
 *
 * - Responsive desktop grid and strict 3-column phone grid (`< 768px`).
 * - Real authorized `coverUrl` ONLY when populated on an eligible public MaterialSummary row;
 *   warm editorial title-card fallback otherwise (never reading `public_book_projections`).
 * - Tapping a book opens the shared preview overlay before launching the existing Book reader.
 */
export default function StudentAllBooksPage() {
  const { user } = useAuth();
  const { navigateTo } = useNavigation('student');
  const { trackAction } = useFeatureTracking(FEATURE_IDS.materials);
  const { isMobile } = useScreenSize();
  const studentId = user?.uid || '';

  const [catalogue, setCatalogue] = useState<readonly StudentMaterialSearchItem[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(Boolean(studentId));
  const [error, setError] = useState<string | null>(null);
  const [accessRevoked, setAccessRevoked] = useState(false);
  const [previewBook, setPreviewBook] = useState<StudentMaterialSearchItem | null>(null);
  const requestIdRef = useRef(0);

  const loadBooks = useCallback(
    async (forceRefresh = false) => {
      const trimmedId = studentId.trim();
      const requestId = ++requestIdRef.current;

      if (!trimmedId) {
        setCatalogue([]);
        setLoading(false);
        setError(null);
        setAccessRevoked(false);
        return;
      }

      setLoading(true);
      setError(null);
      setAccessRevoked(false);

      try {
        const authorized = await loadAuthorizedStudentCatalogue(trimmedId, { forceRefresh });
        if (requestId !== requestIdRef.current) return;
        setCatalogue(authorized);
      } catch (err) {
        if (requestId !== requestIdRef.current) return;
        if (isAccessRevokedError(err)) {
          clearStudentMaterialSearchCache(trimmedId);
          setCatalogue([]);
          setAccessRevoked(true);
          setError('Your access to Books could not be verified. Please sign in again.');
        } else {
          setError(
            err instanceof Error && err.message
              ? err.message
              : 'Could not load public Books right now. Please try again.',
          );
        }
      } finally {
        if (requestId === requestIdRef.current) {
          setLoading(false);
        }
      }
    },
    [studentId],
  );

  useEffect(() => {
    void loadBooks(true);
    return () => {
      requestIdRef.current += 1;
    };
  }, [loadBooks]);

  const allBooksCount = useMemo(
    () => catalogue.filter((item) => item.materialKind === 'book').length,
    [catalogue],
  );

  const searchResult = useMemo(() => {
    if (accessRevoked) {
      return { items: [] as readonly StudentMaterialSearchItem[], totalMatches: 0 };
    }
    return searchAuthorizedMaterials(catalogue, {
      query,
      facets: { materialKinds: ['book'] },
      sort: query.trim() ? 'best_match' : 'title_asc',
    });
  }, [accessRevoked, catalogue, query]);

  const handleOpenBook = (book: StudentMaterialSearchItem) => {
    trackAction('openPublicBook', { bookId: book.materialId, source: 'all_books' });
    setPreviewBook(null);
    const target = buildPublicBookLaunchTarget(book.materialId);
    navigateTo(
      'STUDENT_PRACTICE',
      { materialId: target.materialId },
      {
        query: target.query,
        reason: 'student_all_books_open',
        state: {
          returnContext: {
            route: 'STUDENT_LIBRARY_BOOKS',
            search: '',
            originLabel: 'All Books',
          },
        },
      },
    );
  };

  return (
    <StudentLayout mobileTitle="All Books">
      <div className="student-lib" data-testid="student-all-books-page">
        <header className="student-lib__books-header">
          <button
            type="button"
            className="student-lib__back-link"
            onClick={() => {
              trackAction('openLibraryFromBooks');
              navigateTo('STUDENT_LIBRARY', undefined, { reason: 'all_books_back_to_library' });
            }}
          >
            <span aria-hidden="true">‹</span> Library
          </button>
          <h1 className="student-heading-display student-lib__books-title">All Books</h1>
          <p className="student-lib__subtitle" style={{ textAlign: 'left' }}>
            Open a book to read or practise from it
          </p>
        </header>

        {allBooksCount > 0 && (
          <div className="student-lib__books-search">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ color: 'var(--student-ink-secondary)', flexShrink: 0 }}>
              <circle cx="10.5" cy="10.5" r="6.5" />
              <path d="m16 16 4 4" />
            </svg>
            <input
              type="search"
              className="student-lib__search-input"
              placeholder="Find a book"
              aria-label="Search books"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              data-testid="all-books-search-input"
            />
            {query.length > 0 && (
              <button
                type="button"
                className="student-lib__clear-btn"
                aria-label="Clear book search"
                onClick={() => setQuery('')}
              >
                ×
              </button>
            )}
          </div>
        )}

        {loading && <StudentSectionState kind="loading" title="Loading books" rows={3} />}

        {!loading && (accessRevoked || error) && (
          <StudentSectionState
            kind="error"
            title={accessRevoked ? 'Books access unavailable' : 'Could not load Books'}
            message={error || 'Unable to load public Books right now.'}
            onRetry={() => void loadBooks(true)}
          />
        )}

        {!loading && !accessRevoked && !error && allBooksCount === 0 && (
          <StudentSectionState
            kind="empty"
            title="No public books available yet"
            message="Published study books will appear here as soon as they are ready for student access."
            action={
              <button
                type="button"
                className="student-btn student-btn--primary"
                onClick={() => {
                  trackAction('openLibraryFromBooks');
                  navigateTo('STUDENT_LIBRARY', undefined, { reason: 'all_books_open_library' });
                }}
              >
                Explore Library
              </button>
            }
          />
        )}

        {!loading && !accessRevoked && !error && allBooksCount > 0 && searchResult.items.length === 0 && (
          <StudentSectionState
            kind="empty"
            title="No books match your search"
            message="Check spelling or clear the search to see all available books."
            action={
              <button
                type="button"
                className="student-btn student-btn--primary"
                onClick={() => setQuery('')}
              >
                Show all books
              </button>
            }
          />
        )}

        {!loading && !accessRevoked && !error && searchResult.items.length > 0 && (
          <section aria-label="Public books catalogue">
            <div className="student-books-grid" data-testid="all-books-grid">
              {searchResult.items.map((book) => (
                <LibraryBookCard key={book.id} book={book} onSelect={setPreviewBook} />
              ))}
            </div>
          </section>
        )}
      </div>

      <LibraryMaterialPreviewOverlay
        item={previewBook}
        studentId={studentId}
        isMobile={isMobile}
        onClose={() => setPreviewBook(null)}
        onStartPractice={() => undefined}
        onOpenBook={handleOpenBook}
      />
    </StudentLayout>
  );
}
