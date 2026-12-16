/**
 * Shared External Notification Templates & Link Builder
 *
 * Renders event messages using authorized placeholders, validates Zalo Bot API
 * length constraints (<= 2000 chars), builds standard role-authenticated app
 * links via `buildRoute(...)`, and attaches the mandatory group visibility notice
 * whenever a group destination is included.
 */

import { buildRoute } from '@/constants/routes';
import {
    compileZaloRichText,
    hasZaloRichMarkup,
    stripZaloRichMarkup,
    type ZaloTextStyleRun,
} from './richText';
import type { HomeworkNotificationEventKind } from './types';

export const ZALO_MAX_MESSAGE_LENGTH = 2000;

export const GROUP_VISIBILITY_NOTICE =
    'Group messages are visible to everyone currently in this Zalo chat.';

export const DEFAULT_ALLOWED_APP_ORIGINS: readonly string[] = [
    'https://hocthem.net',
    'https://www.hocthem.net',
    'https://app.hocthem.net',
    'https://kahoot.hocthem.net',
    'https://portal.hocthem.net',
    'https://mstu.work',
    'https://app.mstu.work',
    'https://kahoot.mstu.work',
    'https://portal.mstu.work',
    'https://kahut1.web.app',
    'https://kahut1.firebaseapp.com',
    'https://temp-a1437.web.app',
    'https://temp-a1437.firebaseapp.com',
    'https://luyentap-pdf-qa-20261021.web.app',
    'https://luyentap-zalo-qa-20261207.web.app',
    'http://localhost:5193',
    'http://localhost:5194',
    'http://localhost:5195',
    'http://localhost:5196',
];

export const AUTHORIZED_PLACEHOLDERS = [
    'className',
    'groupName',
    'homeworkTitle',
    'dueDate',
    'homeworkLink',
    'changeSummary',
] as const;

export type AuthorizedPlaceholder = (typeof AUTHORIZED_PLACEHOLDERS)[number];

const AUTHORIZED_PLACEHOLDER_SET: ReadonlySet<string> = new Set(AUTHORIZED_PLACEHOLDERS);
const PLACEHOLDER_PATTERN = /\{\{([^{}]+)\}\}/g;
const SAFE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const UNSAFE_CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]+/gu;
const FORBIDDEN_LINK_PARAMS = /(?:^|[?&])(token|auth|session|jwt|studentId|uid|email)=/i;
const LITERAL_LINK = /(?:https?:\/\/|www\.|\/student\/homework\/|(?:^|\s)\/\/\S)/iu;
export const FORBIDDEN_LITERAL_LINK_ERROR = 'Message text must use {{homeworkLink}} for the homework link.';
const EMPTY_MESSAGE_ERROR = 'Rendered notification message cannot be empty.';

export function containsForbiddenLiteralLink(customTemplate: string): boolean {
    return LITERAL_LINK.test(customTemplate) || LITERAL_LINK.test(stripZaloRichMarkup(customTemplate));
}

export function getCustomTemplateSaveError(customTemplate: unknown): string | undefined {
    if (customTemplate === undefined) return undefined;
    if (typeof customTemplate !== 'string') return FORBIDDEN_LITERAL_LINK_ERROR;
    if (containsForbiddenLiteralLink(customTemplate)) return FORBIDDEN_LITERAL_LINK_ERROR;
    return stripZaloRichMarkup(customTemplate) ? undefined : EMPTY_MESSAGE_ERROR;
}

export type TemplateScope = 'group_class' | 'group_saved' | 'individual';

export const DEFAULT_HOMEWORK_TEMPLATES: Readonly<
    Record<HomeworkNotificationEventKind, Readonly<Record<TemplateScope, string>>>
> = {
    homework_assigned: {
        group_class:
            'New homework for {{className}}: "{{homeworkTitle}}". Due: {{dueDate}}. Open in LuyenTap: {{homeworkLink}}',
        group_saved:
            'New homework for {{groupName}}: "{{homeworkTitle}}". Due: {{dueDate}}. Open in LuyenTap: {{homeworkLink}}',
        individual:
            'New homework assigned: "{{homeworkTitle}}". Due: {{dueDate}}. Open in LuyenTap: {{homeworkLink}}',
    },
    homework_deadline_reminder: {
        group_class:
            'Reminder for {{className}}: "{{homeworkTitle}}" is due tomorrow ({{dueDate}}). Please ignore if you already submitted. Open: {{homeworkLink}}',
        group_saved:
            'Reminder for {{groupName}}: "{{homeworkTitle}}" is due tomorrow ({{dueDate}}). Please ignore if you already submitted. Open: {{homeworkLink}}',
        individual:
            'Reminder: "{{homeworkTitle}}" is due tomorrow ({{dueDate}}). Open in LuyenTap: {{homeworkLink}}',
    },
    homework_updated: {
        group_class:
            'Homework updated for {{className}}: "{{homeworkTitle}}" Changes: {{changeSummary}}. Open in LuyenTap: {{homeworkLink}}',
        group_saved:
            'Homework updated for {{groupName}}: "{{homeworkTitle}}" Changes: {{changeSummary}}. Open in LuyenTap: {{homeworkLink}}',
        individual:
            'Homework update: "{{homeworkTitle}}" Changes: {{changeSummary}}. Open in LuyenTap: {{homeworkLink}}',
    },
};

export interface TemplateValues {
    readonly className?: string;
    readonly groupName?: string;
    readonly homeworkTitle?: string;
    readonly dueDate?: string;
    readonly homeworkLink?: string;
    readonly changeSummary?: string;
}

export interface RenderedTemplateResult {
    readonly text: string;
    readonly textStyles: readonly ZaloTextStyleRun[];
    readonly richMarkup: string;
    readonly length: number;
    readonly maxLength: number;
    readonly isValid: boolean;
    readonly errors: readonly string[];
    readonly unsupportedPlaceholders: readonly string[];
    readonly groupVisibilityNotice: string | null;
}

function escapeRichPlaceholderValue(value: string): string {
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function sanitizePlaceholderValue(value: string | undefined): string {
    if (!value) return '';
    return value.replace(UNSAFE_CONTROL_CHARS, ' ').replace(/\s+/gu, ' ').trim();
}

function sanitizeChangeSummary(value: string | undefined): string {
    return sanitizePlaceholderValue(value).slice(0, 280).trim();
}

function normalizeOrigin(origin: string): string {
    return origin.trim().replace(/\/+$/, '').toLowerCase();
}

/**
 * Builds a standard role-authenticated student homework URL using `buildRoute`.
 * Never includes pre-authenticated tokens or student-identifying parameters.
 */
export function buildHomeworkAppUrl(
    homeworkId: string,
    appBaseUrl?: string,
    allowedAppOrigins: readonly string[] = DEFAULT_ALLOWED_APP_ORIGINS,
): string {
    const trimmedId = homeworkId.trim();
    if (!SAFE_ID_PATTERN.test(trimmedId)) {
        throw new Error(`Invalid homeworkId for notification link: "${homeworkId}"`);
    }

    const routePath = buildRoute('STUDENT_HOMEWORK_DETAIL', { homeworkId: trimmedId });
    if (!appBaseUrl) {
        return routePath;
    }

    const normalizedBase = appBaseUrl.trim().replace(/\/+$/, '');
    const allowedSet = new Set(allowedAppOrigins.map(normalizeOrigin));
    if (!/^https?:\/\/[^/?#]+$/i.test(normalizedBase) || !allowedSet.has(normalizeOrigin(normalizedBase))) {
        throw new Error(`Invalid or disallowed appBaseUrl for notification link: "${appBaseUrl}"`);
    }

    return `${normalizedBase}${routePath}`;
}

export function isSafeHomeworkLink(
    link: string,
    allowedAppOrigins: readonly string[] = DEFAULT_ALLOWED_APP_ORIGINS,
): boolean {
    const trimmed = link.trim();
    if (!trimmed) return false;
    if (FORBIDDEN_LINK_PARAMS.test(trimmed)) return false;
    if (trimmed.includes('?') || trimmed.includes('#')) return false;

    const relativePattern = /^\/student\/homework\/[A-Za-z0-9_-]{1,128}$/;
    if (relativePattern.test(trimmed)) {
        return true;
    }

    const absoluteMatch = /^(https?:\/\/[^/?#]+)(\/student\/homework\/[A-Za-z0-9_-]{1,128})$/i.exec(
        trimmed,
    );
    if (!absoluteMatch) return false;

    const origin = normalizeOrigin(absoluteMatch[1]);
    const allowedSet = new Set(allowedAppOrigins.map(normalizeOrigin));
    return allowedSet.has(origin);
}

export function getDefaultHomeworkTemplate(
    eventKind: HomeworkNotificationEventKind,
    scope: TemplateScope,
): string {
    return DEFAULT_HOMEWORK_TEMPLATES[eventKind][scope];
}

export interface RenderNotificationTemplateInput {
    readonly eventKind: HomeworkNotificationEventKind;
    readonly scope: TemplateScope;
    readonly customTemplate?: string;
    readonly values: TemplateValues;
    readonly includesGroupDestination: boolean;
    readonly maxLength?: number;
    readonly allowedAppOrigins?: readonly string[];
}

export function renderNotificationTemplate(
    input: RenderNotificationTemplateInput,
): RenderedTemplateResult {
    const requestedMax = input.maxLength ?? ZALO_MAX_MESSAGE_LENGTH;
    const maxLength = Math.max(1, Math.min(requestedMax, ZALO_MAX_MESSAGE_LENGTH));
    const rawTemplate = input.customTemplate ?? getDefaultHomeworkTemplate(input.eventKind, input.scope);

    const unsupportedPlaceholders: string[] = [];
    const seenUnsupported = new Set<string>();
    const errors: string[] = [];
    if (input.customTemplate !== undefined && containsForbiddenLiteralLink(input.customTemplate)) {
        errors.push(FORBIDDEN_LITERAL_LINK_ERROR);
    }

    const templateUsesHomeworkLink = /\{\{\s*homeworkLink\s*\}\}/.test(rawTemplate);
    if (input.values.homeworkLink !== undefined && input.values.homeworkLink.trim().length > 0) {
        if (!isSafeHomeworkLink(input.values.homeworkLink, input.allowedAppOrigins)) {
            errors.push(
                'Homework link must be a standard role-authenticated LuyenTap URL on an allowed origin without tokens or query parameters.',
            );
        }
    } else if (templateUsesHomeworkLink) {
        errors.push('Homework link is required when the template includes {{homeworkLink}}.');
    }

    const sanitizedValues: Record<AuthorizedPlaceholder, string> = {
        className: sanitizePlaceholderValue(input.values.className),
        groupName: sanitizePlaceholderValue(input.values.groupName),
        homeworkTitle: sanitizePlaceholderValue(input.values.homeworkTitle),
        dueDate: sanitizePlaceholderValue(input.values.dueDate),
        homeworkLink: sanitizePlaceholderValue(input.values.homeworkLink),
        changeSummary: sanitizeChangeSummary(input.values.changeSummary),
    };

    const isRichTemplate = hasZaloRichMarkup(rawTemplate);
    let substitutedMarkup = rawTemplate
        .replace(PLACEHOLDER_PATTERN, (match, rawKey: string) => {
            const key = rawKey.trim();
            if (!AUTHORIZED_PLACEHOLDER_SET.has(key)) {
                if (!seenUnsupported.has(key)) {
                    seenUnsupported.add(key);
                    unsupportedPlaceholders.push(key);
                }
                return match;
            }
            const value = sanitizedValues[key as AuthorizedPlaceholder];
            return isRichTemplate ? escapeRichPlaceholderValue(value) : value;
        })
        .replace(UNSAFE_CONTROL_CHARS, ' ');
    if (!sanitizedValues.changeSummary) {
        substitutedMarkup = substitutedMarkup.replace(/\s+Changes:\s*\./gu, '.');
    }

    const compiled = compileZaloRichText(substitutedMarkup);
    const rendered = compiled.text;

    if (unsupportedPlaceholders.length > 0) {
        errors.push(
            `Unsupported template placeholder(s): ${unsupportedPlaceholders.join(', ')}.`,
        );
    }

    if (rendered.length === 0) {
        errors.push(EMPTY_MESSAGE_ERROR);
    }

    if (rendered.length > maxLength) {
        errors.push(
            `Rendered notification message exceeds the ${maxLength}-character limit (${rendered.length} characters).`,
        );
    }

    return {
        text: rendered,
        textStyles: compiled.textStyles,
        richMarkup: substitutedMarkup.trim(),
        length: rendered.length,
        maxLength,
        isValid: errors.length === 0,
        errors,
        unsupportedPlaceholders,
        groupVisibilityNotice: input.includesGroupDestination ? GROUP_VISIBILITY_NOTICE : null,
    };
}
