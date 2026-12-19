import React, { useRef, useState } from 'react';
import { StudentOverlaySurface } from '../ui';
import type { HomeAttentionItem, HomeAttentionResult } from './homeSelectors';

export interface HomeAttentionPyramidProps {
  isMobile: boolean;
  layoutMode?: 'beside' | 'above';
  attention: HomeAttentionResult;
  error?: string | null;
  onRetry?: () => void;
  onActivateItem: (item: HomeAttentionItem) => void;
  onOpenAcademicRecord?: () => void;
}

function renderAttentionIcon(kind: HomeAttentionItem['kind']) {
  if (kind === 'overdue' || kind === 'due_today') {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
        <circle cx="12" cy="12" r="8" />
        <path d="M12 7v5l3 2" strokeLinecap="round" />
      </svg>
    );
  }
  if (kind === 'feedback' || kind === 'pending_review') {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
        <path d="M5 5h14v11h-7l-5 4v-4H5z" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M9 9h6M9 12h4" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
      <rect x="5" y="4" width="14" height="16" rx="2" />
      <path d="M9 8h6M9 12h6M9 16h3" strokeLinecap="round" />
    </svg>
  );
}

function getToneClass(kind: HomeAttentionItem['kind']): string {
  if (kind === 'overdue' || kind === 'due_today') return 'student-home-pyramid__item--urgent';
  if (kind === 'feedback' || kind === 'pending_review') return 'student-home-pyramid__item--feedback';
  return '';
}

/**
 * Protected Needs Your Attention widening pyramid (HM-3, HM-4).
 * Up to 3 items in a centered widening pyramid; 4+ items open in StudentOverlaySurface;
 * multiple live sessions get a compact always-discoverable entry so none are hidden.
 */
export const HomeAttentionPyramid: React.FC<HomeAttentionPyramidProps> = ({
  isMobile,
  layoutMode = 'beside',
  attention,
  error = null,
  onRetry,
  onActivateItem,
  onOpenAcademicRecord,
}) => {
  const [overflowOpen, setOverflowOpen] = useState(false);
  const overflowBtnRef = useRef<HTMLButtonElement | null>(null);

  const { pyramidItems, overflowItems, items, hasUrgentOrLive } = attention;
  const hasPendingReviews = items.some((item) => item.kind === 'pending_review');
  const isAboveDesktop = !isMobile && layoutMode === 'above';
  const hasMetaAction =
    overflowItems.length > 0 || (overflowItems.length === 0 && hasPendingReviews && Boolean(onOpenAcademicRecord));

  return (
    <section
      className={
        isAboveDesktop
          ? 'student-home-attention student-home-attention--above'
          : 'student-home-attention'
      }
      aria-label="Needs your attention"
      data-testid="home-attention-pyramid"
      data-layout-mode={isAboveDesktop ? 'above' : 'beside'}
    >
      {isAboveDesktop && (
        <svg
          className="student-home-attention__flourish student-home-attention__flourish--left"
          viewBox="0 0 64 64"
          aria-hidden="true"
          focusable="false"
          data-urgent={String(hasUrgentOrLive)}
          data-testid="home-attention-flourish-left"
        >
          {hasUrgentOrLive ? (
            <>
              <path d="M31 7 7 49Q5 55 12 55H52Q59 55 55 48L33 8Q32 5 31 7Z" />
              <path d="M32 23v13M32 43h.1" />
            </>
          ) : (
            <>
              <path d="M17 13h29v30H34L23 52v-9h-6z" />
              <path d="M24 23h15M24 30h11M47 6l4-4M55 15l6-1" />
            </>
          )}
        </svg>
      )}

      <div
        className={
          isAboveDesktop && !hasMetaAction
            ? 'student-home-attention__head student-home-attention__head--empty'
            : 'student-home-attention__head'
        }
      >
        <h2 className="student-home-attention__heading">Needs your attention</h2>

        <div className="student-home-attention__meta">
          {overflowItems.length > 0 && (
            <button
              ref={overflowBtnRef}
              type="button"
              className="student-home-attention__more"
              onClick={() => setOverflowOpen(true)}
              data-testid="home-attention-overflow-trigger"
              aria-label={`+${overflowItems.length} more needing attention`}
            >
              +{overflowItems.length} more
            </button>
          )}
          {overflowItems.length === 0 && hasPendingReviews && onOpenAcademicRecord && (
            <button
              type="button"
              className="student-home-attention__more"
              onClick={onOpenAcademicRecord}
              data-testid="home-see-all-reviews-btn"
            >
              See all reviews
            </button>
          )}
        </div>
      </div>

      <div className="student-home-attention__center">
        {error && (
          <div
            role="alert"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              padding: '8px 12px',
              marginBottom: 4,
              borderRadius: 10,
              background: '#FBF3EE',
              border: '1px solid #E5CFC3',
              fontSize: '0.82rem',
              color: '#6E3524',
              width: '100%',
            }}
          >
            <span>{error}</span>
            {onRetry && (
              <button type="button" className="student-home__quiet-link" onClick={onRetry}>
                Retry
              </button>
            )}
          </div>
        )}

        {pyramidItems.length === 0 ? (
          <div
            className="student-home-attention__caught-up"
            data-testid="home-attention-caught-up"
          >
            You are caught up for now. Nothing urgent needs your attention.
          </div>
        ) : (
          <div className="student-home-pyramid">
            {pyramidItems.map((item, index) => (
              <button
                key={item.id}
                type="button"
                className={`student-home-pyramid__item student-home-pyramid__item--tier-${index} ${getToneClass(item.kind)}`}
                onClick={() => onActivateItem(item)}
                data-testid={`home-attention-item-${index}`}
              >
                <span className="student-home-pyramid__icon">
                  {renderAttentionIcon(item.kind)}
                </span>
                <span className="student-home-pyramid__content">
                  <span className="student-home-pyramid__title">{item.title}</span>
                  <span className="student-home-pyramid__status">
                    {item.statusLabel}
                    {isMobile && item.secondaryMeta ? ` · ${item.secondaryMeta}` : ''}
                  </span>
                </span>
                <span className="student-home-pyramid__chev" aria-hidden="true">›</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {isAboveDesktop && (
        <svg
          className="student-home-attention__flourish student-home-attention__flourish--right"
          viewBox="0 0 64 64"
          aria-hidden="true"
          focusable="false"
          data-urgent={String(hasUrgentOrLive)}
          data-testid="home-attention-flourish-right"
        >
          <path d="M52 30H12m13-13L12 30l13 13M46 23l7-5M46 37l7 5" />
        </svg>
      )}

      <StudentOverlaySurface
        open={overflowOpen}
        onClose={() => setOverflowOpen(false)}
        variant={isMobile ? 'bottom-sheet' : 'slide-over'}
        title="Needs your attention"
        description={`${items.length} items ranked by urgency`}
        returnFocusTo={overflowBtnRef}
        testId="home-attention-overflow-overlay"
        footer={
          hasPendingReviews && onOpenAcademicRecord ? (
            <button
              type="button"
              className="student-btn"
              style={{ width: '100%' }}
              onClick={() => {
                setOverflowOpen(false);
                onOpenAcademicRecord();
              }}
              data-testid="home-see-all-reviews-btn"
            >
              See all reviews
            </button>
          ) : undefined
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`student-home-pyramid__item ${getToneClass(item.kind)}`}
              style={{ width: '100%', maxWidth: '100%' }}
              onClick={() => {
                setOverflowOpen(false);
                onActivateItem(item);
              }}
            >
              <span className="student-home-pyramid__icon">
                {renderAttentionIcon(item.kind)}
              </span>
              <span className="student-home-pyramid__content">
                <span className="student-home-pyramid__title">{item.title}</span>
                <span className="student-home-pyramid__status">
                  {item.statusLabel}
                  {item.secondaryMeta ? ` · ${item.secondaryMeta}` : ''}
                </span>
              </span>
              <span className="student-home-pyramid__chev" aria-hidden="true">›</span>
            </button>
          ))}
        </div>
      </StudentOverlaySurface>
    </section>
  );
};
