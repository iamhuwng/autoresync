let readingV2StudioPrefetched = false;

/**
 * Idempotently prefetches the lazy-loaded ReadingV2StudioPage bundle on user
 * intent (hover/focus in Teacher Lobby or Reading V2 Master Edit modal) so
 * entering Reading V2 Studio skips the cold chunk download pause.
 */
export function prefetchReadingV2Studio(): void {
  if (readingV2StudioPrefetched) return;
  readingV2StudioPrefetched = true;
  void import('../pages/ReadingV2StudioPage.tsx').catch(() => {
    readingV2StudioPrefetched = false;
  });
}
