import React, { useState } from 'react';
import type { StudentMaterialSearchItem } from '../../../services/studentMaterialSearch.service';
import { formatExamTypeLabel } from './libraryLabels';

export interface LibraryBookCardProps {
  book: StudentMaterialSearchItem;
  onSelect: (book: StudentMaterialSearchItem) => void;
}

const COVER_PALETTE = [
  { bg: '#788C78', ink: '#FFFDF7', muted: 'rgba(255, 253, 247, 0.86)', light: false },
  { bg: '#8B969E', ink: '#FFFDF7', muted: 'rgba(255, 253, 247, 0.86)', light: false },
  { bg: '#A28D76', ink: '#FFFDF7', muted: 'rgba(255, 253, 247, 0.86)', light: false },
  { bg: '#8B849B', ink: '#FFFDF7', muted: 'rgba(255, 253, 247, 0.86)', light: false },
  { bg: '#9A936C', ink: '#FFFDF7', muted: 'rgba(255, 253, 247, 0.86)', light: false },
  { bg: '#F3ECDF', ink: '#40533E', muted: '#706B60', light: true },
] as const;

function pickCoverPalette(seed: string) {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return COVER_PALETTE[Math.abs(hash) % COVER_PALETTE.length];
}

/**
 * Reusable Book card for Library Bookshelf and All Books catalogue (LB-8).
 *
 * Renders a real authorized `coverUrl` ONLY when populated on an eligible
 * public MaterialSummary row, with clean error fallback to the warm editorial
 * book cover (never broken images, never reading `public_book_projections`).
 */
export const LibraryBookCard: React.FC<LibraryBookCardProps> = ({ book, onSelect }) => {
  const [coverFailed, setCoverFailed] = useState(false);
  const showCover = Boolean(book.coverUrl && !coverFailed);
  const palette = pickCoverPalette(book.id || book.title);
  const programLabel = formatExamTypeLabel(book.examType) || 'BOOK';

  return (
    <button
      type="button"
      className="student-book-card"
      onClick={() => onSelect(book)}
      data-testid={`library-book-card-${book.id}`}
    >
      <div
        className={`student-book-cover-wrap ${showCover ? 'student-book-cover-wrap--image' : ''} ${palette.light && !showCover ? 'student-book-cover-wrap--paper' : ''}`}
        style={
          !showCover
            ? ({
                '--book-cover-bg': palette.bg,
                '--book-cover-ink': palette.ink,
                '--book-cover-muted': palette.muted,
              } as React.CSSProperties)
            : undefined
        }
      >
        {showCover ? (
          <img
            src={book.coverUrl}
            alt=""
            className="student-book-cover-img"
            loading="lazy"
            onError={() => setCoverFailed(true)}
          />
        ) : (
          <>
            <span className="student-book-fallback-eyebrow">{programLabel}</span>
            <span className="student-book-fallback-title">{book.title}</span>
            <span className="student-book-fallback-pages">
              {typeof book.physicalPageCount === 'number' && book.physicalPageCount > 0
                ? `${book.physicalPageCount} pages`
                : 'Learning collection'}
            </span>
          </>
        )}
      </div>

      <span className="student-book-caption">{book.title}</span>
    </button>
  );
};
