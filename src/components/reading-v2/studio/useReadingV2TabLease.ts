import { useCallback, useEffect, useRef, useState } from 'react';

type TabLeaseMessage =
  | { readonly type: 'probe'; readonly tabId: string }
  | { readonly type: 'lease-held'; readonly tabId: string }
  | { readonly type: 'heartbeat'; readonly tabId: string }
  | { readonly type: 'take-over'; readonly tabId: string; readonly takeOverId: string }
  | { readonly type: 'claim'; readonly tabId: string }
  | { readonly type: 'release'; readonly tabId: string };

export interface UseReadingV2TabLeaseOptions {
  readonly probeTimeoutMs?: number;
  readonly heartbeatIntervalMs?: number;
  readonly staleHolderTimeoutMs?: number;
}

export interface ReadingV2TabLeaseState {
  readonly hasLease: boolean;
  readonly acquiring: boolean;
  readonly otherTabActive: boolean;
  readonly takeOver: () => void;
}

export const READING_V2_TAB_LEASE_PROBE_MS = 120;
export const READING_V2_TAB_LEASE_HEARTBEAT_MS = 3000;
export const READING_V2_TAB_LEASE_STALE_MS = 9000;

let tabCounter = 0;

function createTabId(): string {
  const timestamp = String(Date.now()).padStart(16, '0');
  tabCounter += 1;
  const counter = String(tabCounter).padStart(6, '0');
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${timestamp}_${counter}_${crypto.randomUUID()}`;
  }
  return `${timestamp}_${counter}_${Math.random().toString(36).slice(2, 8)}`;
}

function getBroadcastChannelCtor(): typeof BroadcastChannel | null {
  if (typeof window === 'undefined') return null;
  const ctor = (window as unknown as { BroadcastChannel?: typeof BroadcastChannel }).BroadcastChannel;
  if (typeof ctor !== 'function') return null;
  // jsdom does not implement browser BroadcastChannel; ignore Node's worker_threads
  // global BroadcastChannel leaked into jsdom unless a test installs a mock channel.
  if (
    typeof navigator !== 'undefined'
    && /jsdom/i.test(navigator.userAgent)
    && Function.prototype.toString.call(ctor).includes('class BroadcastChannel extends EventTarget')
  ) {
    return null;
  }
  return ctor;
}

function postLeaseMessage(channel: BroadcastChannel | null, message: TabLeaseMessage): void {
  if (!channel) return;
  try { channel.postMessage(message); } catch { /* ignore closed/restricted channel */ }
}

/**
 * Mobile-portability-safe cross-tab lease keyed by `reading-v2-studio:${draftId}`.
 * Starts read-only while probing existing tabs, heartbeats while holding the lease so
 * silently closed/crashed holders expire automatically, resolves concurrent takeovers
 * deterministically, and gracefully degrades when BroadcastChannel is unavailable.
 */
export function useReadingV2TabLease(
  draftId: string,
  options?: UseReadingV2TabLeaseOptions,
): ReadingV2TabLeaseState {
  const probeTimeoutMs = options?.probeTimeoutMs ?? READING_V2_TAB_LEASE_PROBE_MS;
  const heartbeatIntervalMs = options?.heartbeatIntervalMs ?? READING_V2_TAB_LEASE_HEARTBEAT_MS;
  const staleHolderTimeoutMs = options?.staleHolderTimeoutMs ?? READING_V2_TAB_LEASE_STALE_MS;

  const canUseChannel = Boolean(draftId && getBroadcastChannelCtor());
  const [hasLease, setHasLease] = useState(!canUseChannel);
  const [acquiring, setAcquiring] = useState(canUseChannel);
  const [otherTabActive, setOtherTabActive] = useState(false);

  const tabIdRef = useRef<string | null>(null);
  const hasLeaseRef = useRef(!canUseChannel);
  const acquiringRef = useRef(canUseChannel);
  const holderTabIdRef = useRef<string | null>(null);
  const lastTakeOverIdRef = useRef<string | null>(null);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const probeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const heartbeatTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const staleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimers = useCallback(() => {
    if (probeTimerRef.current !== null) {
      clearTimeout(probeTimerRef.current);
      probeTimerRef.current = null;
    }
    if (heartbeatTimerRef.current !== null) {
      clearInterval(heartbeatTimerRef.current);
      heartbeatTimerRef.current = null;
    }
    if (staleTimerRef.current !== null) {
      clearTimeout(staleTimerRef.current);
      staleTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    let active = true;
    clearTimers();
    const BroadcastChannelCtor = getBroadcastChannelCtor();
    if (!draftId || !BroadcastChannelCtor) {
      hasLeaseRef.current = true;
      acquiringRef.current = false;
      holderTabIdRef.current = null;
      lastTakeOverIdRef.current = null;
      setHasLease(true);
      setAcquiring(false);
      setOtherTabActive(false);
      return undefined;
    }

    let channel: BroadcastChannel;
    try {
      channel = new BroadcastChannelCtor(`reading-v2-studio:${draftId}`);
    } catch {
      hasLeaseRef.current = true;
      acquiringRef.current = false;
      setHasLease(true);
      setAcquiring(false);
      setOtherTabActive(false);
      return undefined;
    }

    channelRef.current = channel;
    tabIdRef.current = createTabId();
    holderTabIdRef.current = null;
    lastTakeOverIdRef.current = null;
    let releasedOnPageHide = false;

    const startHeartbeat = () => {
      if (heartbeatTimerRef.current !== null) clearInterval(heartbeatTimerRef.current);
      heartbeatTimerRef.current = setInterval(() => {
        if (!active || !hasLeaseRef.current || !tabIdRef.current) return;
        postLeaseMessage(channel, { type: 'heartbeat', tabId: tabIdRef.current });
      }, heartbeatIntervalMs);
    };

    const claimLease = (announce: 'claim' | 'none' = 'claim') => {
      if (!active) return;
      if (probeTimerRef.current !== null) {
        clearTimeout(probeTimerRef.current);
        probeTimerRef.current = null;
      }
      if (staleTimerRef.current !== null) {
        clearTimeout(staleTimerRef.current);
        staleTimerRef.current = null;
      }
      holderTabIdRef.current = null;
      acquiringRef.current = false;
      hasLeaseRef.current = true;
      setAcquiring(false);
      setHasLease(true);
      setOtherTabActive(false);
      startHeartbeat();
      if (announce === 'claim' && tabIdRef.current) {
        postLeaseMessage(channel, { type: 'claim', tabId: tabIdRef.current });
      }
    };

    const armStaleHolderTimeout = () => {
      if (staleTimerRef.current !== null) clearTimeout(staleTimerRef.current);
      staleTimerRef.current = setTimeout(() => {
        staleTimerRef.current = null;
        if (!active || hasLeaseRef.current || !holderTabIdRef.current) return;
        claimLease('claim');
      }, staleHolderTimeoutMs);
    };

    const yieldTo = (otherTabId: string) => {
      if (!active) return;
      if (probeTimerRef.current !== null) {
        clearTimeout(probeTimerRef.current);
        probeTimerRef.current = null;
      }
      if (heartbeatTimerRef.current !== null) {
        clearInterval(heartbeatTimerRef.current);
        heartbeatTimerRef.current = null;
      }
      holderTabIdRef.current = otherTabId;
      acquiringRef.current = false;
      hasLeaseRef.current = false;
      setAcquiring(false);
      setHasLease(false);
      setOtherTabActive(true);
      armStaleHolderTimeout();
    };

    const beginProbe = (tabId: string) => {
      clearTimers();
      holderTabIdRef.current = null;
      hasLeaseRef.current = false;
      acquiringRef.current = true;
      setHasLease(false);
      setAcquiring(true);
      setOtherTabActive(false);
      postLeaseMessage(channel, { type: 'probe', tabId });
      probeTimerRef.current = setTimeout(() => {
        probeTimerRef.current = null;
        if (!active || holderTabIdRef.current || hasLeaseRef.current) return;
        claimLease('claim');
      }, probeTimeoutMs);
    };

    const handleMessage = (event: MessageEvent<TabLeaseMessage>) => {
      if (!active) return;
      const data = event.data;
      const myTabId = tabIdRef.current;
      if (!myTabId || !data || typeof data !== 'object' || data.tabId === myTabId) return;

      if (data.type === 'probe') {
        if (hasLeaseRef.current) {
          postLeaseMessage(channel, { type: 'lease-held', tabId: myTabId });
        } else if (acquiringRef.current && myTabId < data.tabId) {
          postLeaseMessage(channel, { type: 'claim', tabId: myTabId });
        }
        return;
      }
      if (data.type === 'heartbeat') {
        if (!hasLeaseRef.current && (holderTabIdRef.current === data.tabId || acquiringRef.current)) {
          yieldTo(data.tabId);
        }
        return;
      }
      if (data.type === 'take-over') {
        const myTakeOverId = lastTakeOverIdRef.current;
        if (!hasLeaseRef.current || !myTakeOverId || data.takeOverId > myTakeOverId) {
          lastTakeOverIdRef.current = null;
          yieldTo(data.tabId);
        } else {
          postLeaseMessage(channel, { type: 'take-over', tabId: myTabId, takeOverId: myTakeOverId });
        }
        return;
      }
      if (data.type === 'lease-held' || data.type === 'claim') {
        if (!hasLeaseRef.current || data.tabId < myTabId) {
          yieldTo(data.tabId);
        } else {
          postLeaseMessage(channel, { type: 'lease-held', tabId: myTabId });
        }
        return;
      }
      if (data.type === 'release' && holderTabIdRef.current === data.tabId) {
        claimLease('claim');
      }
    };

    const handlePageHide = () => {
      if (!active || !hasLeaseRef.current || !tabIdRef.current) return;
      clearTimers();
      hasLeaseRef.current = false;
      acquiringRef.current = false;
      releasedOnPageHide = true;
      setHasLease(false);
      setAcquiring(false);
      postLeaseMessage(channel, { type: 'release', tabId: tabIdRef.current });
    };

    const handlePageShow = (event: Event) => {
      if (!active) return;
      const persisted = Boolean((event as PageTransitionEvent).persisted);
      if (!persisted && !releasedOnPageHide) return;
      releasedOnPageHide = false;
      const nextId = createTabId();
      tabIdRef.current = nextId;
      beginProbe(nextId);
    };

    channel.addEventListener('message', handleMessage);
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pagehide', handlePageHide);
      window.addEventListener('pageshow', handlePageShow);
    }
    beginProbe(tabIdRef.current);

    return () => {
      active = false;
      clearTimers();
      if (hasLeaseRef.current && tabIdRef.current) {
        hasLeaseRef.current = false;
        postLeaseMessage(channel, { type: 'release', tabId: tabIdRef.current });
      }
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('pagehide', handlePageHide);
        window.removeEventListener('pageshow', handlePageShow);
      }
      channel.removeEventListener('message', handleMessage);
      channelRef.current = null;
      try { channel.close(); } catch { /* ignore close errors */ }
    };
  }, [clearTimers, draftId, heartbeatIntervalMs, probeTimeoutMs, staleHolderTimeoutMs]);

  const takeOver = useCallback(() => {
    clearTimers();
    const takeOverId = createTabId();
    lastTakeOverIdRef.current = takeOverId;
    holderTabIdRef.current = null;
    acquiringRef.current = false;
    hasLeaseRef.current = true;
    setAcquiring(false);
    setHasLease(true);
    setOtherTabActive(false);
    const channel = channelRef.current;
    if (channel && tabIdRef.current) {
      postLeaseMessage(channel, { type: 'take-over', tabId: tabIdRef.current, takeOverId });
      heartbeatTimerRef.current = setInterval(() => {
        if (!hasLeaseRef.current || !tabIdRef.current) return;
        postLeaseMessage(channel, { type: 'heartbeat', tabId: tabIdRef.current });
      }, heartbeatIntervalMs);
    }
  }, [clearTimers, heartbeatIntervalMs]);

  return { hasLease, acquiring, otherTabActive, takeOver };
}
