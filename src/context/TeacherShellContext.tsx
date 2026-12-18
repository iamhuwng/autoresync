import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { RouteName, RouteParams } from '../constants/routes';

export interface TeacherBreadcrumbItem {
    readonly label: string;
    readonly route?: RouteName;
    readonly params?: RouteParams;
}

export interface TeacherShellHeaderConfig {
    readonly route: RouteName;
    readonly pageTitle: string;
    readonly documentTitle?: string;
    readonly dateLabel?: string;
    readonly breadcrumbs?: readonly TeacherBreadcrumbItem[];
    readonly skipHref?: string;
    readonly skipLabel?: string;
    readonly layoutClassName?: string;
    readonly layoutAttrs?: Record<string, string | undefined>;
    readonly viewportClassName?: string;
    readonly onWorkspaceAction?: (action: string, metadata?: Record<string, unknown>) => void;
    readonly onLogout?: () => void | Promise<void>;
}

export type TeacherNavigationGuard = () => boolean | Promise<boolean>;

interface TeacherShellActionsValue {
    readonly isPersistentShell: boolean;
    readonly viewportRef: React.RefObject<HTMLDivElement | null>;
    readonly setHeaderConfig: (ownerId: symbol, config: TeacherShellHeaderConfig | null) => void;
    readonly setNavigationGuard: (ownerId: symbol, guard: TeacherNavigationGuard | null) => void;
    readonly runNavigationGuard: TeacherNavigationGuard;
    readonly invokeWorkspaceAction: (action: string, metadata?: Record<string, unknown>) => void;
    readonly invokeLogout: () => void | Promise<void>;
}

function areBreadcrumbsEqual(
    a?: readonly TeacherBreadcrumbItem[],
    b?: readonly TeacherBreadcrumbItem[],
): boolean {
    if (a === b) return true;
    if (!a || !b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
        if (a[i].label !== b[i].label || a[i].route !== b[i].route) return false;
        const pa = a[i].params;
        const pb = b[i].params;
        if (pa !== pb && JSON.stringify(pa ?? null) !== JSON.stringify(pb ?? null)) return false;
    }
    return true;
}

function areAttrsEqual(
    a?: Record<string, string | undefined>,
    b?: Record<string, string | undefined>,
): boolean {
    if (a === b) return true;
    if (!a || !b) return false;
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    return keysA.every((key) => a[key] === b[key]);
}

function areHeaderConfigsVisuallyEqual(
    a: TeacherShellHeaderConfig,
    b: TeacherShellHeaderConfig,
): boolean {
    return (
        a.route === b.route
        && a.pageTitle === b.pageTitle
        && a.documentTitle === b.documentTitle
        && a.dateLabel === b.dateLabel
        && a.skipHref === b.skipHref
        && a.skipLabel === b.skipLabel
        && a.layoutClassName === b.layoutClassName
        && a.viewportClassName === b.viewportClassName
        && areBreadcrumbsEqual(a.breadcrumbs, b.breadcrumbs)
        && areAttrsEqual(a.layoutAttrs, b.layoutAttrs)
    );
}

const TeacherShellActionsContext = createContext<TeacherShellActionsValue | null>(null);
const TeacherShellHeaderStateContext = createContext<TeacherShellHeaderConfig | null>(null);

export const TeacherShellProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [headerEntry, setHeaderEntry] = useState<{ ownerId: symbol; config: TeacherShellHeaderConfig } | null>(null);
    const guardRef = useRef<{ ownerId: symbol; guard: TeacherNavigationGuard } | null>(null);
    const actionCallbackRef = useRef<TeacherShellHeaderConfig['onWorkspaceAction']>(undefined);
    const logoutCallbackRef = useRef<TeacherShellHeaderConfig['onLogout']>(undefined);
    const viewportRef = useRef<HTMLDivElement | null>(null);

    const setHeaderConfig = useCallback((ownerId: symbol, config: TeacherShellHeaderConfig | null) => {
        if (config !== null) {
            actionCallbackRef.current = config.onWorkspaceAction;
            logoutCallbackRef.current = config.onLogout;
        }
        setHeaderEntry((current) => {
            if (config === null) {
                if (current && current.ownerId === ownerId) {
                    actionCallbackRef.current = undefined;
                    logoutCallbackRef.current = undefined;
                    return null;
                }
                return current;
            }
            if (current && current.ownerId === ownerId && areHeaderConfigsVisuallyEqual(current.config, config)) {
                return current;
            }
            return { ownerId, config };
        });
    }, []);

    const setNavigationGuard = useCallback((ownerId: symbol, guard: TeacherNavigationGuard | null) => {
        if (guard === null) {
            if (guardRef.current?.ownerId === ownerId) {
                guardRef.current = null;
            }
            return;
        }
        guardRef.current = { ownerId, guard };
    }, []);

    const runNavigationGuard = useCallback((): boolean | Promise<boolean> => {
        const current = guardRef.current;
        if (!current) {
            return true;
        }
        try {
            const result = current.guard();
            if (result !== null && typeof result === 'object' && typeof (result as PromiseLike<boolean>).then === 'function') {
                return Promise.resolve(result).then(Boolean, () => false);
            }
            return Boolean(result);
        } catch {
            return false;
        }
    }, []);

    const invokeWorkspaceAction = useCallback((action: string, metadata?: Record<string, unknown>) => {
        actionCallbackRef.current?.(action, metadata);
    }, []);

    const invokeLogout = useCallback(() => {
        return logoutCallbackRef.current?.();
    }, []);

    // Actions object is 100% referentially stable across header updates, preventing child re-renders.
    const actions = useMemo<TeacherShellActionsValue>(() => ({
        isPersistentShell: true,
        viewportRef,
        setHeaderConfig,
        setNavigationGuard,
        runNavigationGuard,
        invokeWorkspaceAction,
        invokeLogout,
    }), [setHeaderConfig, setNavigationGuard, runNavigationGuard, invokeWorkspaceAction, invokeLogout]);

    return (
        <TeacherShellActionsContext.Provider value={actions}>
            <TeacherShellHeaderStateContext.Provider value={headerEntry?.config ?? null}>
                {children}
            </TeacherShellHeaderStateContext.Provider>
        </TeacherShellActionsContext.Provider>
    );
};

export function useTeacherShellContext(): (TeacherShellActionsValue & { readonly headerConfig: TeacherShellHeaderConfig | null }) | null {
    const actions = useContext(TeacherShellActionsContext);
    const headerConfig = useContext(TeacherShellHeaderStateContext);
    return useMemo(() => {
        if (!actions) return null;
        return { ...actions, headerConfig };
    }, [actions, headerConfig]);
}

export function useTeacherShellActions(): TeacherShellActionsValue | null {
    return useContext(TeacherShellActionsContext);
}

const useIsomorphicLayoutEffect = typeof document !== 'undefined' ? useLayoutEffect : useEffect;

/**
 * Registers the active page's header metadata with the persistent TeacherShellRoute.
 * Safe no-op when rendered outside TeacherShellRoute (standalone/test mode).
 */
export function useTeacherShellHeader(config: TeacherShellHeaderConfig | null): void {
    const actions = useContext(TeacherShellActionsContext);
    const ownerRef = useRef<symbol>(Symbol('teacher-shell-header'));

    useIsomorphicLayoutEffect(() => {
        if (!actions) return;
        actions.setHeaderConfig(ownerRef.current, config);
    }, [actions, config]);

    useIsomorphicLayoutEffect(() => {
        if (!actions) return;
        const ownerId = ownerRef.current;
        return () => {
            actions.setHeaderConfig(ownerId, null);
        };
    }, [actions]);
}

/**
 * Registers an unsaved-work guard checked before shell navigation or sign-out.
 */
export function useTeacherNavigationGuard(guard: TeacherNavigationGuard | null): void {
    const actions = useContext(TeacherShellActionsContext);
    const ownerRef = useRef<symbol>(Symbol('teacher-shell-guard'));

    useEffect(() => {
        if (!actions) return;
        actions.setNavigationGuard(ownerRef.current, guard);
    }, [actions, guard]);

    useEffect(() => {
        if (!actions) return;
        const ownerId = ownerRef.current;
        return () => {
            actions.setNavigationGuard(ownerId, null);
        };
    }, [actions]);
}
