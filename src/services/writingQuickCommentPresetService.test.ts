import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDoc, runTransaction, setDoc } from 'firebase/firestore';
import {
    addTeacherQuickCommentPreset,
    DEFAULT_QUICK_COMMENT_PRESETS,
    deleteTeacherQuickCommentPreset,
    updateTeacherQuickCommentPreset,
} from './writingQuickCommentPresetService';

vi.mock('./firebase', () => ({
    firestore: {},
}));

vi.mock('firebase/firestore', () => ({
    doc: vi.fn((_db: unknown, ...parts: string[]) => parts.join('/')),
    getDoc: vi.fn(),
    setDoc: vi.fn(),
    runTransaction: vi.fn(),
}));

vi.mock('./restoreGuard', () => ({
    withRestoreGuard:
        (_name: string, _fallback: unknown) =>
            (fn: (...args: any[]) => Promise<any>) =>
                fn,
}));

describe('writingQuickCommentPresetService', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('throws instead of wiping custom presets when Firestore read fails during add', async () => {
        (runTransaction as any).mockRejectedValue(new Error('network unavailable'));

        await expect(
            addTeacherQuickCommentPreset('teacher-1', {
                id: 'custom-new',
                text: 'Check punctuation',
                categoryId: 'gra',
                categoryLabel: 'GRA',
                color: '#ef4444',
                isDefault: false,
            })
        ).rejects.toThrow('network unavailable');

        expect(setDoc).not.toHaveBeenCalled();
        expect(getDoc).not.toHaveBeenCalled();
    });

    it('adds, updates, and deletes custom presets atomically inside a transaction', async () => {
        let storedPresets: any[] = [
            {
                id: 'custom-1',
                text: 'Original custom',
                categoryId: 'lr',
                categoryLabel: 'LR',
                color: '#f97316',
                isDefault: false,
            },
        ];

        (runTransaction as any).mockImplementation(async (_db: unknown, cb: any) =>
            cb({
                get: async () => ({
                    exists: () => true,
                    data: () => ({ presets: storedPresets }),
                }),
                set: (_ref: unknown, data: any) => {
                    storedPresets = data.presets;
                },
            })
        );

        const afterAdd = await addTeacherQuickCommentPreset('teacher-1', {
            id: 'custom-2',
            text: 'Use formal tone',
            categoryId: 'lr',
            categoryLabel: 'LR',
            color: '#f97316',
            isDefault: false,
            taskScope: 2,
        });
        expect(afterAdd.length).toBe(DEFAULT_QUICK_COMMENT_PRESETS.length + 2);
        expect(storedPresets.map((p) => p.id)).toEqual(['custom-1', 'custom-2']);

        const afterUpdate = await updateTeacherQuickCommentPreset('teacher-1', 'custom-2', {
            text: 'Use academic register',
            categoryId: 'tr',
            taskScope: 2,
        });
        const updated = afterUpdate.find((p) => p.id === 'custom-2');
        expect(updated?.text).toBe('Use academic register');
        expect(updated?.categoryId).toBe('tr');

        const afterDelete = await deleteTeacherQuickCommentPreset('teacher-1', 'custom-1');
        expect(afterDelete.some((p) => p.id === 'custom-1')).toBe(false);
        expect(storedPresets.map((p) => p.id)).toEqual(['custom-2']);
    });

    it('preserves explicit taskScope="both" on ta and tr presets across add and update', async () => {
        let storedPresets: any[] = [];

        (runTransaction as any).mockImplementation(async (_db: unknown, cb: any) =>
            cb({
                get: async () => ({
                    exists: () => storedPresets.length > 0,
                    data: () => ({ presets: storedPresets }),
                }),
                set: (_ref: unknown, data: any) => {
                    storedPresets = data.presets;
                },
            })
        );

        const afterAdd = await addTeacherQuickCommentPreset('teacher-1', {
            id: 'custom-ta-both',
            text: 'Address all parts of the prompt',
            categoryId: 'ta',
            categoryLabel: 'TA',
            color: '#4F7A8C',
            isDefault: false,
            taskScope: 'both',
        });

        const added = afterAdd.find((p) => p.id === 'custom-ta-both');
        expect(added?.taskScope).toBe('both');
        expect(storedPresets[0]?.taskScope).toBe('both');

        const afterUpdate = await updateTeacherQuickCommentPreset('teacher-1', 'custom-ta-both', {
            text: 'Address all prompt requirements',
            categoryId: 'tr',
            taskScope: 'both',
        });
        const updated = afterUpdate.find((p) => p.id === 'custom-ta-both');
        expect(updated?.categoryId).toBe('tr');
        expect(updated?.taskScope).toBe('both');
    });
});
