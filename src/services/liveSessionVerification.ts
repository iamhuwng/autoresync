export type LiveSessionCheckResult =
  | { active: true }
  | { active: false; reason: 'ended' | 'unavailable' };

/**
 * Re-verifies in RTDB that a live session is still active/joinable (`waiting` or `in-progress`)
 * before setting player session data and navigating (HM-4, CJ-3, Q130, Q140).
 */
export async function verifyLiveSessionActive(sessionCode: string): Promise<LiveSessionCheckResult> {
  const normalized = sessionCode?.trim();
  if (!normalized) {
    return { active: false, reason: 'ended' };
  }

  try {
    const [{ get, ref }, { database }] = await Promise.all([
      import('firebase/database'),
      import('./firebase'),
    ]);
    const snapshot = await get(ref(database, `game_sessions/${normalized}`));
    if (!snapshot.exists()) {
      return { active: false, reason: 'ended' };
    }
    const value = snapshot.val() as { status?: string } | null;
    const status = value?.status;
    if (status === 'waiting' || status === 'in-progress') {
      return { active: true };
    }
    return { active: false, reason: 'ended' };
  } catch {
    return { active: false, reason: 'unavailable' };
  }
}
