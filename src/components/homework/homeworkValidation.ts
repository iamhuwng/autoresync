import type { CreateHomeworkInput } from '../../services/homeworkManager';
import type { HomeworkConfig } from '../../types/homework.types';

export type PositiveIntegerDraftResult = {
  value: number | null;
  error: string | null;
};

export function parsePositiveIntegerDraft(
  raw: string | number | null | undefined,
  options: { label?: string; min?: number; max?: number; optional?: boolean } = {},
): PositiveIntegerDraftResult {
  const label = options.label ?? 'Value';
  const optional = options.optional ?? true;
  const text = raw == null ? '' : String(raw).trim();

  if (text === '') {
    return optional
      ? { value: null, error: null }
      : { value: null, error: `${label} is required.` };
  }
  if (!/^\d+$/.test(text)) {
    return { value: null, error: `${label} must be a positive whole number.` };
  }

  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < 1) {
    return { value: null, error: `${label} must be a positive whole number.` };
  }
  if (options.min !== undefined && value < options.min) {
    return { value: null, error: `${label} must be at least ${options.min}.` };
  }
  if (options.max !== undefined && value > options.max) {
    return { value: null, error: `${label} must be at most ${options.max}.` };
  }
  return { value, error: null };
}

export interface ScheduleValidationInput {
  availableFrom?: Date | null;
  dueDate?: Date | null;
  now?: Date;
  requireFutureDueDate?: boolean;
}

export interface ScheduleValidationResult {
  errors: string[];
  activeErrors: string[];
  minDate: Date;
}

export function validateHomeworkSchedule({
  availableFrom = null,
  dueDate = null,
  now = new Date(),
  requireFutureDueDate = false,
}: ScheduleValidationInput): ScheduleValidationResult {
  const errors: string[] = [];
  const activeErrors: string[] = [];
  const nowTime = now.getTime();
  const availableTime = availableFrom?.getTime();
  const dueTime = dueDate?.getTime();

  if (availableFrom && !Number.isFinite(availableTime)) {
    const msg = 'Available date is invalid.';
    errors.push(msg);
    activeErrors.push(msg);
  }

  if (!dueDate || !Number.isFinite(dueTime)) {
    errors.push('Due date is required.');
  } else {
    if (availableFrom && Number.isFinite(availableTime) && dueTime! <= availableTime!) {
      const msg = 'Due date must be after the available date.';
      errors.push(msg);
      activeErrors.push(msg);
    }
    if (requireFutureDueDate && dueTime! <= nowTime) {
      const msg = 'Due date must be in the future.';
      errors.push(msg);
      activeErrors.push(msg);
    }
  }

  const minTime = requireFutureDueDate
    ? Math.max(nowTime, Number.isFinite(availableTime) ? availableTime! : nowTime)
    : Number.isFinite(availableTime) ? availableTime! : nowTime;
  return { errors, activeErrors, minDate: new Date(minTime) };
}

export function validateHomeworkConfig(
  config: Partial<HomeworkConfig> | null | undefined,
  options: { maxAttemptsMax?: number } = {},
): string[] {
  if (!config) return ['Homework settings are required.'];
  const errors: string[] = [];
  const timer = parsePositiveIntegerDraft(config.timerMinutes, { label: 'Time limit' });
  const attempts = parsePositiveIntegerDraft(config.maxAttempts, {
    label: 'Max attempts',
    min: 1,
    ...(options.maxAttemptsMax !== undefined ? { max: options.maxAttemptsMax } : {}),
  });
  if (timer.error) errors.push(timer.error);
  if (attempts.error) errors.push(attempts.error);
  return errors;
}

export function validateCreateHomeworkInput(
  input: Partial<CreateHomeworkInput> | null | undefined,
  options: { now?: Date; requireFutureDueDate?: boolean } = {},
): string[] {
  if (!input) return ['Homework settings are required.'];
  const errors = validateHomeworkSchedule({
    availableFrom: input.availableFrom,
    dueDate: input.dueDate,
    now: options.now,
    requireFutureDueDate: options.requireFutureDueDate ?? true,
  }).errors;
  const maxAttemptsMax =
    input.materialType === 'thcs-test'
      ? 5
      : input.materialSkill === 'writing'
        ? 3
        : undefined;
  errors.push(...validateHomeworkConfig(input.config, { maxAttemptsMax }));
  if (!input.target) errors.push('A class or at least one student is required.');
  if (!input.materialId) errors.push('A material is required.');
  if (!input.teacherId) errors.push('A teacher is required.');
  return errors;
}
