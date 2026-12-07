let studioPrefetched = false;

/**
 * Idempotently prefetches the lazy-loaded ListeningV2StudioPage bundle on user
 * intent (hover/focus in Teacher Lobby or Listening Parts panel) so entering
 * Studio skips the cold chunk download pause.
 */
export function prefetchListeningV2Studio(): void {
  if (studioPrefetched) return;
  studioPrefetched = true;
  void import('../pages/ListeningV2StudioPage.tsx').catch(() => {
    studioPrefetched = false;
  });
}
