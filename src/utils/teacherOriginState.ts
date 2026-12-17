import type { RouteName, RouteParams } from '../constants/routes';

export interface TeacherOriginState {
    readonly originRoute: RouteName;
    readonly originLabel: string;
    readonly originParams?: RouteParams;
    readonly tab?: string;
    readonly view?: string;
    readonly occurrence?: string;
    readonly search?: string;
    readonly filters?: Record<string, string>;
    readonly grouping?: string;
    readonly layout?: string;
    readonly showDone?: boolean;
    readonly scrollTop?: number;
    readonly parentOrigin?: TeacherOriginState;
}

export interface TeacherRouteStateCarrier {
    readonly teacherOrigin?: TeacherOriginState;
}

function cloneTeacherOrigin(origin: TeacherOriginState, depth = 0): TeacherOriginState {
    return {
        ...origin,
        originParams: origin.originParams ? { ...origin.originParams } : undefined,
        filters: origin.filters ? { ...origin.filters } : undefined,
        parentOrigin: origin.parentOrigin && depth < 4
            ? cloneTeacherOrigin(origin.parentOrigin, depth + 1)
            : undefined,
    };
}

export function createTeacherOriginState(origin: TeacherOriginState): TeacherRouteStateCarrier {
    return {
        teacherOrigin: cloneTeacherOrigin(origin),
    };
}

function isValidTeacherOrigin(candidate: unknown, depth = 0): candidate is TeacherOriginState {
    if (!candidate || typeof candidate !== 'object' || depth > 4) {
        return false;
    }
    const record = candidate as Record<string, unknown>;
    if (typeof record.originRoute !== 'string' || typeof record.originLabel !== 'string') {
        return false;
    }
    if (record.parentOrigin !== undefined && !isValidTeacherOrigin(record.parentOrigin, depth + 1)) {
        return false;
    }
    return true;
}

export function readTeacherOriginState(locationState: unknown): TeacherOriginState | null {
    if (!locationState || typeof locationState !== 'object') {
        return null;
    }
    const candidate = (locationState as TeacherRouteStateCarrier).teacherOrigin;
    if (!isValidTeacherOrigin(candidate)) {
        return null;
    }
    return candidate;
}

export function buildOriginBackLabel(origin: TeacherOriginState | null, fallbackLabel: string): string {
    const label = origin?.originLabel?.trim() || fallbackLabel;
    return `Back to ${label}`;
}
