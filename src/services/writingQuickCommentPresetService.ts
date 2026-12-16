import { doc, getDoc, runTransaction, setDoc } from 'firebase/firestore';
// @ts-ignore - JS firebase module
import { firestore as db } from './firebase';
import { deepRemoveUndefined } from './draftCloudService';
import { withRestoreGuard } from './restoreGuard';
import {
    COMMENT_CATEGORIES,
    type CommentCategoryId,
    type QuickCommentPreset,
} from '../types/ielts-writing.types';

const PRESET_DOC_ID = 'writingQuickCommentPresets';

export const DEFAULT_QUICK_COMMENT_PRESETS: QuickCommentPreset[] = [
    { id: 'gra-1', text: 'Subject-verb agreement', categoryId: 'gra', categoryLabel: 'GRA', color: COMMENT_CATEGORIES.gra.color, isDefault: true, taskScope: 'both' },
    { id: 'gra-2', text: 'Wrong tense', categoryId: 'gra', categoryLabel: 'GRA', color: COMMENT_CATEGORIES.gra.color, isDefault: true, taskScope: 'both' },
    { id: 'gra-3', text: 'Article error', categoryId: 'gra', categoryLabel: 'GRA', color: COMMENT_CATEGORIES.gra.color, isDefault: true, taskScope: 'both' },
    { id: 'gra-4', text: 'Run-on sentence', categoryId: 'gra', categoryLabel: 'GRA', color: COMMENT_CATEGORIES.gra.color, isDefault: true, taskScope: 'both' },
    { id: 'gra-5', text: 'Fragment', categoryId: 'gra', categoryLabel: 'GRA', color: COMMENT_CATEGORIES.gra.color, isDefault: true, taskScope: 'both' },
    { id: 'lr-1', text: 'Word choice', categoryId: 'lr', categoryLabel: 'LR', color: COMMENT_CATEGORIES.lr.color, isDefault: true, taskScope: 'both' },
    { id: 'lr-2', text: 'Repetitive vocabulary', categoryId: 'lr', categoryLabel: 'LR', color: COMMENT_CATEGORIES.lr.color, isDefault: true, taskScope: 'both' },
    { id: 'lr-3', text: 'Informal register', categoryId: 'lr', categoryLabel: 'LR', color: COMMENT_CATEGORIES.lr.color, isDefault: true, taskScope: 'both' },
    { id: 'lr-4', text: 'Spelling error', categoryId: 'lr', categoryLabel: 'LR', color: COMMENT_CATEGORIES.lr.color, isDefault: true, taskScope: 'both' },
    { id: 'cc-1', text: 'Needs transition word', categoryId: 'cc', categoryLabel: 'CC', color: COMMENT_CATEGORIES.cc.color, isDefault: true, taskScope: 'both' },
    { id: 'cc-2', text: 'Weak paragraph structure', categoryId: 'cc', categoryLabel: 'CC', color: COMMENT_CATEGORIES.cc.color, isDefault: true, taskScope: 'both' },
    { id: 'cc-3', text: 'Unclear reference', categoryId: 'cc', categoryLabel: 'CC', color: COMMENT_CATEGORIES.cc.color, isDefault: true, taskScope: 'both' },
    { id: 'ta-1', text: 'Off-topic', categoryId: 'ta', categoryLabel: 'TA', color: COMMENT_CATEGORIES.ta.color, isDefault: true, taskScope: 1 },
    { id: 'ta-2', text: "Doesn't address the prompt", categoryId: 'ta', categoryLabel: 'TA', color: COMMENT_CATEGORIES.ta.color, isDefault: true, taskScope: 1 },
    { id: 'ta-3', text: 'Missing key overview', categoryId: 'ta', categoryLabel: 'TA', color: COMMENT_CATEGORIES.ta.color, isDefault: true, taskScope: 1 },
    { id: 'tr-1', text: 'Position unclear or undeveloped', categoryId: 'tr', categoryLabel: 'TR', color: COMMENT_CATEGORIES.tr.color, isDefault: true, taskScope: 2 },
    { id: 'tr-2', text: 'Needs stronger supporting examples', categoryId: 'tr', categoryLabel: 'TR', color: COMMENT_CATEGORIES.tr.color, isDefault: true, taskScope: 2 },
];

function normalizePreset(preset: QuickCommentPreset): QuickCommentPreset {
    const categoryId = (
        preset.categoryId in COMMENT_CATEGORIES
            ? preset.categoryId
            : 'uncategorized'
    ) as CommentCategoryId;
    const category = COMMENT_CATEGORIES[categoryId];
    const taskScope: 1 | 2 | 'both' =
        preset.taskScope === 1 || preset.taskScope === 2 || preset.taskScope === 'both'
            ? preset.taskScope
            : categoryId === 'ta'
                ? 1
                : categoryId === 'tr'
                    ? 2
                    : 'both';

    return {
        ...preset,
        text: typeof preset.text === 'string' ? preset.text.trim() : '',
        categoryId,
        categoryLabel: category.label,
        color: category.color,
        taskScope,
    };
}

function getPresetDocRef(teacherId: string) {
    return doc(db, 'users', teacherId, 'settings', PRESET_DOC_ID);
}

function getCustomPresets(presets: QuickCommentPreset[]): QuickCommentPreset[] {
    return presets
        .filter((preset) => !preset.isDefault)
        .map((preset) => ({
            ...normalizePreset(preset),
            isDefault: false,
        }))
        .filter((preset) => preset.text.length > 0);
}

function extractCustomPresetsFromDocData(data: Record<string, unknown> | undefined): QuickCommentPreset[] {
    if (!data || !Array.isArray(data.presets)) {
        return [];
    }
    return (data.presets as QuickCommentPreset[])
        .map((item) => ({ ...normalizePreset(item), isDefault: false }))
        .filter((item) => item.text.length > 0);
}

async function readCustomPresetsStrict(teacherId: string): Promise<QuickCommentPreset[]> {
    const snap = await getDoc(getPresetDocRef(teacherId));
    if (!snap.exists()) {
        return [];
    }
    return extractCustomPresetsFromDocData(snap.data() as Record<string, unknown>);
}

export async function getTeacherQuickCommentPresets(
    teacherId: string
): Promise<QuickCommentPreset[]> {
    try {
        const customPresets = await readCustomPresetsStrict(teacherId);
        return [...DEFAULT_QUICK_COMMENT_PRESETS, ...customPresets];
    } catch (error) {
        console.error('Failed to load writing quick comment presets:', error);
        return [...DEFAULT_QUICK_COMMENT_PRESETS];
    }
}

export const saveTeacherQuickCommentPresets = withRestoreGuard<void>(
    'WritingQuickCommentPresetsSave',
    undefined as unknown as void
)(async (
    teacherId: string,
    presets: QuickCommentPreset[]
): Promise<void> => {
    const customPresets = getCustomPresets(presets);
    const sanitized = deepRemoveUndefined({
        presets: customPresets,
        updatedAt: Date.now(),
    });

    await setDoc(getPresetDocRef(teacherId), sanitized, { merge: true });
});

async function mutateTeacherCustomPresets(
    teacherId: string,
    mutator: (currentCustom: QuickCommentPreset[]) => QuickCommentPreset[] | null,
): Promise<QuickCommentPreset[]> {
    const refDoc = getPresetDocRef(teacherId);

    // Prefer an atomic Firestore transaction; fall back cleanly to strict read + write when
    // unit tests mock getDoc/setDoc without runTransaction.
    if (typeof runTransaction === 'function') {
        try {
            const updatedCustom = await runTransaction(db, async (tx) => {
                const snap = await tx.get(refDoc);
                const currentCustom = snap.exists()
                    ? extractCustomPresetsFromDocData(snap.data() as Record<string, unknown>)
                    : [];
                const nextCustom = mutator(currentCustom);
                if (!nextCustom) {
                    return currentCustom;
                }
                const sanitized = deepRemoveUndefined({
                    presets: getCustomPresets(nextCustom),
                    updatedAt: Date.now(),
                });
                tx.set(refDoc, sanitized, { merge: true });
                return getCustomPresets(nextCustom);
            });
            return [...DEFAULT_QUICK_COMMENT_PRESETS, ...updatedCustom];
        } catch (error) {
            // Re-throw real Firestore errors; never swallow read/permission failures and wipe presets.
            if (error instanceof Error && !/runTransaction/i.test(error.message)) {
                throw error;
            }
        }
    }

    // Strict read throws on network/permission failure instead of silently wiping custom presets.
    const currentCustom = await readCustomPresetsStrict(teacherId);
    const nextCustom = mutator(currentCustom);
    if (!nextCustom) {
        return [...DEFAULT_QUICK_COMMENT_PRESETS, ...currentCustom];
    }
    const nextAll = [...DEFAULT_QUICK_COMMENT_PRESETS, ...getCustomPresets(nextCustom)];
    await saveTeacherQuickCommentPresets(teacherId, nextAll);
    return nextAll;
}

export const addTeacherQuickCommentPreset = withRestoreGuard<QuickCommentPreset[]>(
    'WritingQuickCommentPresetsAdd',
    [...DEFAULT_QUICK_COMMENT_PRESETS]
)(async (
    teacherId: string,
    preset: QuickCommentPreset
): Promise<QuickCommentPreset[]> => {
    const normalized = normalizePreset({
        ...preset,
        isDefault: false,
        createdByTeacherId: teacherId,
        createdAt: preset.createdAt ?? Date.now(),
        updatedAt: Date.now(),
    });
    if (!normalized.text) {
        throw new Error('Quick comment text cannot be empty');
    }

    return mutateTeacherCustomPresets(teacherId, (currentCustom) => [
        ...currentCustom.filter((item) => item.id !== normalized.id),
        normalized,
    ]);
});

export const updateTeacherQuickCommentPreset = withRestoreGuard<QuickCommentPreset[]>(
    'WritingQuickCommentPresetsUpdate',
    [...DEFAULT_QUICK_COMMENT_PRESETS]
)(async (
    teacherId: string,
    presetId: string,
    patch: { text?: string; categoryId?: CommentCategoryId; taskScope?: 1 | 2 | 'both' }
): Promise<QuickCommentPreset[]> => {
    return mutateTeacherCustomPresets(teacherId, (currentCustom) => {
        const target = currentCustom.find((item) => item.id === presetId);
        if (!target) {
            return null;
        }
        const updated = normalizePreset({
            ...target,
            ...patch,
            isDefault: false,
            updatedAt: Date.now(),
        });
        if (!updated.text) {
            throw new Error('Quick comment text cannot be empty');
        }
        return currentCustom.map((item) => (item.id === presetId ? updated : item));
    });
});

export const deleteTeacherQuickCommentPreset = withRestoreGuard<QuickCommentPreset[]>(
    'WritingQuickCommentPresetsDelete',
    [...DEFAULT_QUICK_COMMENT_PRESETS]
)(async (
    teacherId: string,
    presetId: string
): Promise<QuickCommentPreset[]> => {
    if (DEFAULT_QUICK_COMMENT_PRESETS.some((item) => item.id === presetId)) {
        return getTeacherQuickCommentPresets(teacherId);
    }

    return mutateTeacherCustomPresets(teacherId, (currentCustom) => {
        if (!currentCustom.some((item) => item.id === presetId)) {
            return null;
        }
        return currentCustom.filter((item) => item.id !== presetId);
    });
});

const writingQuickCommentPresetService = {
    DEFAULT_QUICK_COMMENT_PRESETS,
    getTeacherQuickCommentPresets,
    saveTeacherQuickCommentPresets,
    addTeacherQuickCommentPreset,
    updateTeacherQuickCommentPreset,
    deleteTeacherQuickCommentPreset,
};

export default writingQuickCommentPresetService;
