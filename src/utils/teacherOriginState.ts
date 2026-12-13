import type { RouteName, RouteParams } from '../constants/routes';

export interface TeacherOriginState {
    readonly originRoute: RouteName;
    readonly originLabel: string;
    readonly originParams?: RouteParams;
    readonly tab?: string;
    readonly search?: string;
    readonly filters?: Record<string, string>;
    readonly grouping?: string;
    readonly layout?: string;
    readonly showDone?: boolean;
    readonly scrollTop?: number;
}

export interface TeacherRouteStateCarrier {
    readonly teacherOrigin?: TeacherOriginState;
}

export function createTeacherOriginState(origin: TeacherOriginState): TeacherRouteStateCarrier {
    return {
        teacherOrigin: {
            ...origin,
            filters: origin.filters ? { ...origin.filters } : undefined,
        },
    };
}

export function readTeacherOriginState(locationState: unknown): TeacherOriginState | null {
    if (!locationState || typeof locationState !== 'object') {
        return null;
    }
    const candidate = (locationState as TeacherRouteStateCarrier).teacherOrigin;
    if (!candidate || typeof candidate !== 'object') {
        return null;
    }
    if (typeof candidate.originRoute !== 'string' || typeof candidate.originLabel !== 'string') {
        return null;
    }
    return candidate;
}

export function buildOriginBackLabel(origin: TeacherOriginState | null, fallbackLabel: string): string {
    const label = origin?.originLabel?.trim() || fallbackLabel;
    return `Back to ${label}`;
}
