/** Millisecond timestamps from Homework documents. Missing overrides fall back to the assignment. */
export interface EffectiveDeadlineInput {
    readonly dueAt: unknown;
    readonly overrideDueAt?: unknown;
    readonly availableFrom?: unknown;
    readonly exempted?: unknown;
    readonly lateSubmissionAllowed?: unknown;
}

function validTime(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

export function resolveEffectiveDeadline({ dueAt, overrideDueAt }: EffectiveDeadlineInput): number {
    const due = overrideDueAt ?? dueAt;
    return validTime(due) ? due : Number.NaN;
}

export function evaluateEffectiveDeadline(input: EffectiveDeadlineInput, at: number) {
    const dueAt = resolveEffectiveDeadline(input);
    const exempted = input.exempted === true;
    const available = validTime(at) && (input.availableFrom == null
        || (validTime(input.availableFrom) && input.availableFrom <= at));
    // Lateness remains a timestamp comparison even for historical, now-exempt attempts.
    const isLate = validTime(at) && at > dueAt;
    const eligible = available && !exempted && validTime(dueAt);
    return {
        dueAt,
        exempted,
        available,
        isLate,
        eligible,
        canSubmit: eligible && (!isLate || input.lateSubmissionAllowed === true),
    };
}
