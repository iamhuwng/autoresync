import { getAuth } from 'firebase/auth';
import { notificationWorkerOrigin } from './notificationCommandClient';
import type { NotificationDeliveryResult } from './notificationProducerClient';

export type OrdinaryEventOutcomeItem = {
    readonly recipient?: 'student' | 'teacher';
    readonly enrollmentId?: string;
    readonly status: 'created' | 'replayed' | 'conflict' | 'failed' | 'unknown' | 'ineligible';
};

export type OrdinaryEventWireResponse = {
    readonly status?: string;
    readonly outcomes?: readonly OrdinaryEventOutcomeItem[];
};

export async function postOrdinaryNotificationEvent(input: {
    payload: Record<string, unknown>;
    intendedCount: number;
    actorUid: string;
    signal?: AbortSignal;
    onStarted?: () => void;
    workerOrigin?: string;
    fetchImpl?: typeof fetch;
}): Promise<NotificationDeliveryResult & { outcomes?: readonly OrdinaryEventOutcomeItem[] }> {
    const rawOrigin = input.workerOrigin ?? import.meta.env.VITE_HOMEWORK_NOTIFICATION_URL;
    if (!rawOrigin?.trim()) {
        return {
            status: 'failed',
            delivered: 0,
            failed: 0,
            unknown: 0,
            unattempted: input.intendedCount,
            code: 'notification_worker_not_configured',
        };
    }

    const user = getAuth().currentUser;
    if (!user || user.uid !== input.actorUid) {
        return {
            status: 'failed',
            delivered: 0,
            failed: 0,
            unknown: 0,
            unattempted: input.intendedCount,
            code: user ? 'notification_actor_changed' : 'notification_unauthenticated',
        };
    }

    const idToken = await user.getIdToken(false);
    if (input.signal?.aborted) {
        return {
            status: 'failed',
            delivered: 0,
            failed: 0,
            unknown: 0,
            unattempted: input.intendedCount,
            code: 'notification_timeout',
        };
    }
    if (getAuth().currentUser?.uid !== input.actorUid) {
        return {
            status: 'failed',
            delivered: 0,
            failed: 0,
            unknown: 0,
            unattempted: input.intendedCount,
            code: 'notification_actor_changed',
        };
    }

    const origin = notificationWorkerOrigin(rawOrigin);
    input.onStarted?.();

    let response: Response;
    try {
        response = await (input.fetchImpl ?? fetch)(`${origin}/events`, {
            method: 'POST',
            credentials: 'omit',
            redirect: 'error',
            signal: input.signal,
            headers: {
                Authorization: `Bearer ${idToken}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(input.payload),
        });
    } catch (error) {
        const message = error instanceof Error ? error.message : 'notification_transport_unknown';
        return {
            status: 'unknown',
            delivered: 0,
            failed: 0,
            unknown: input.intendedCount,
            unattempted: 0,
            code: input.signal?.aborted ? 'notification_timeout' : message,
        };
    }

    let body: OrdinaryEventWireResponse = {};
    try {
        body = (await response.json()) as OrdinaryEventWireResponse;
    } catch {
        // Non-JSON error body maps to unknown/failed below.
    }

    if (Array.isArray(body.outcomes) && body.outcomes.length > 0) {
        let delivered = 0;
        let failed = 0;
        let unknown = 0;
        for (const item of body.outcomes) {
            if (item.status === 'created' || item.status === 'replayed') {
                delivered += 1;
            } else if (item.status === 'conflict' || item.status === 'failed') {
                failed += 1;
            } else if (item.status === 'unknown') {
                unknown += 1;
            }
            // 'ineligible' is intentionally excluded from delivered/failed/unknown counts.
        }
        if (unknown > 0) {
            return {
                status: 'unknown',
                delivered,
                failed,
                unknown,
                unattempted: 0,
                code: body.status || 'partial_delivery_unknown',
                outcomes: body.outcomes,
            };
        }
        if (failed > 0) {
            return {
                status: 'failed',
                delivered,
                failed,
                unknown: 0,
                unattempted: 0,
                code: body.status || 'partial_delivery_failed',
                outcomes: body.outcomes,
            };
        }
        if (delivered === 0 && body.outcomes.every(item => item.status === 'ineligible')) {
            return {
                status: 'skipped',
                delivered: 0,
                failed: 0,
                unknown: 0,
                unattempted: 0,
                code: 'all_ineligible',
                outcomes: body.outcomes,
            };
        }
        return {
            status: 'written',
            delivered,
            failed: 0,
            unknown: 0,
            unattempted: 0,
            outcomes: body.outcomes,
        };
    }

    if (response.ok && (body.status === 'created' || body.status === 'replayed')) {
        return {
            status: 'written',
            delivered: input.intendedCount,
            failed: 0,
            unknown: 0,
            unattempted: 0,
        };
    }

    if (response.status === 429) {
        return {
            status: 'failed',
            delivered: 0,
            failed: 0,
            unknown: 0,
            unattempted: input.intendedCount,
            code: body.status || 'notification_rate_limited',
        };
    }

    const definite = [400, 401, 403, 404, 409].includes(response.status);
    const code = body.status || `notification_http_${response.status}`;
    if (definite) {
        return {
            status: 'failed',
            delivered: 0,
            failed: input.intendedCount,
            unknown: 0,
            unattempted: 0,
            code,
        };
    }
    return {
        status: 'unknown',
        delivered: 0,
        failed: 0,
        unknown: input.intendedCount,
        unattempted: 0,
        code,
    };
}
