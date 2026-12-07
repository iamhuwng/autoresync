import { useCallback, useEffect, useRef, useState } from 'react';

type TabLeaseMessage =
  | { readonly type: 'probe'; readonly tabId: string }
  | { readonly type: 'lease-held'; readonly tabId: string }
  | { readonly type: 'take-over'; readonly tabId: string }
  | { readonly type: 'claim'; readonly tabId: string }
  | { readonly type: 'release'; readonly tabId: string };

export interface ListeningV2TabLeaseState {
  readonly hasLease: boolean;
  readonly otherTabActive: boolean;
  readonly takeOver: () => void;
}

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
  if (typeof globalThis === 'undefined') return null;
  const ctor = (globalThis as { BroadcastChannel?: typeof BroadcastChannel }).BroadcastChannel;
  return typeof ctor === 'function' ? ctor : null;
}

function postLeaseMessage(channel: BroadcastChannel | null, message: TabLeaseMessage): void {
  if (!channel) return;
  try {
    channel.postMessage(message);
  } catch {
    // Ignore closed-channel or restricted-environment errors.
  }
}

interface LeaseHandlersContext {
  getTabId: () => string;
  setTabId: (nextId: string) => void;
  hasLeaseRef: React.MutableRefObject<boolean>;
  holderTabIdRef: React.MutableRefObject<string | null>;
  setHasLease: (value: boolean) => void;
  setOtherTabActive: (value: boolean) => void;
  channel: BroadcastChannel;
}

function createLeaseHandlers(ctx: LeaseHandlersContext) {
  let releasedOnPageHide = false;
  const postSafe = (message: TabLeaseMessage) => postLeaseMessage(ctx.channel, message);
  const yieldTo = (otherTabId: string) => {
    ctx.holderTabIdRef.current = otherTabId;
    ctx.hasLeaseRef.current = false;
    ctx.setHasLease(false);
    ctx.setOtherTabActive(true);
  };

  const handleMessage = (event: MessageEvent<TabLeaseMessage>) => {
    const data = event.data;
    const myTabId = ctx.getTabId();
    if (!data || typeof data !== 'object' || data.tabId === myTabId) return;

    if (data.type === 'probe') {
      if (ctx.hasLeaseRef.current) postSafe({ type: 'lease-held', tabId: myTabId });
      return;
    }
    if (data.type === 'take-over') {
      yieldTo(data.tabId);
      return;
    }
    if (data.type === 'lease-held' || data.type === 'claim') {
      // Timestamp-prefixed tabIds guarantee an already-open tab beats a newly opened or
      // bfcache-restored tab, while simultaneous opens break ties without double-yielding.
      if (!ctx.hasLeaseRef.current || data.tabId < myTabId) {
        yieldTo(data.tabId);
      } else {
        postSafe({ type: 'lease-held', tabId: myTabId });
      }
      return;
    }
    if (data.type === 'release' && ctx.holderTabIdRef.current === data.tabId) {
      ctx.holderTabIdRef.current = null;
      ctx.hasLeaseRef.current = true;
      ctx.setHasLease(true);
      ctx.setOtherTabActive(false);
      postSafe({ type: 'claim', tabId: myTabId });
    }
  };

  const handlePageHide = () => {
    if (!ctx.hasLeaseRef.current) return;
    ctx.hasLeaseRef.current = false;
    releasedOnPageHide = true;
    ctx.setHasLease(false);
    postSafe({ type: 'release', tabId: ctx.getTabId() });
  };

  const handlePageShow = (event: Event) => {
    const persisted = Boolean((event as PageTransitionEvent).persisted);
    if (!persisted && !releasedOnPageHide) return;
    releasedOnPageHide = false;
    const nextId = createTabId();
    ctx.setTabId(nextId);
    ctx.holderTabIdRef.current = null;
    ctx.hasLeaseRef.current = true;
    ctx.setHasLease(true);
    ctx.setOtherTabActive(false);
    postSafe({ type: 'probe', tabId: nextId });
  };

  return { handleMessage, handlePageHide, handlePageShow };
}

/**
 * Mobile-portability-safe cross-tab lease helper keyed on `testId`.
 * Uses BroadcastChannel when available with deterministic tie-breaking on
 * simultaneous opens, release elections, and `pagehide`/`pageshow` lifecycle,
 * gracefully degrading to a no-op single-tab lease where BroadcastChannel is unavailable.
 */
export function useListeningV2TabLease(testId: string): ListeningV2TabLeaseState {
  const [hasLease, setHasLease] = useState(true);
  const [otherTabActive, setOtherTabActive] = useState(false);

  const tabIdRef = useRef<string | null>(null);
  const hasLeaseRef = useRef(true);
  const holderTabIdRef = useRef<string | null>(null);
  const channelRef = useRef<BroadcastChannel | null>(null);

  useEffect(() => {
    hasLeaseRef.current = true;
    holderTabIdRef.current = null;
    setHasLease(true);
    setOtherTabActive(false);

    const BroadcastChannelCtor = getBroadcastChannelCtor();
    if (!testId || !BroadcastChannelCtor) return undefined;

    let channel: BroadcastChannel;
    try {
      channel = new BroadcastChannelCtor(`listening-v2-studio-lease:${testId}`);
    } catch {
      return undefined;
    }

    channelRef.current = channel;
    tabIdRef.current = createTabId();

    const { handleMessage, handlePageHide, handlePageShow } = createLeaseHandlers({
      getTabId: () => tabIdRef.current!,
      setTabId: (nextId) => { tabIdRef.current = nextId; },
      hasLeaseRef,
      holderTabIdRef,
      setHasLease,
      setOtherTabActive,
      channel,
    });

    channel.addEventListener('message', handleMessage);
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pagehide', handlePageHide);
      window.addEventListener('pageshow', handlePageShow);
    }
    postLeaseMessage(channel, { type: 'probe', tabId: tabIdRef.current });

    return () => {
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
      try {
        channel.close();
      } catch {
        // Ignore close errors.
      }
    };
  }, [testId]);

  const takeOver = useCallback(() => {
    holderTabIdRef.current = null;
    hasLeaseRef.current = true;
    setHasLease(true);
    setOtherTabActive(false);
    if (tabIdRef.current) {
      postLeaseMessage(channelRef.current, { type: 'take-over', tabId: tabIdRef.current });
    }
  }, []);

  return { hasLease, otherTabActive, takeOver };
}
