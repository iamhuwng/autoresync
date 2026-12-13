import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_MATERIAL_TEST_TYPES } from '../../services/materialCatalog/testTypeConfig.service';
import { matchesActiveTestType, useMaterialsTestTypes } from './useMaterialsTestTypes';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  set: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  diagnostic: vi.fn(),
}));

vi.mock('firebase/database', () => ({
  get: mocks.get,
  ref: (_database, path) => path,
  set: mocks.set,
}));
vi.mock('../../services/firebase', () => ({ database: {} }));
vi.mock('../../components/modern/ToastNotification', () => ({
  toast: { success: mocks.success, error: mocks.error },
}));
vi.mock('../../utils/teacherMaterialsDiagnostics', () => ({
  getTeacherMaterialsDiagnosticTime: () => 0,
  getTeacherMaterialsElapsedMs: () => 1,
  logTeacherMaterialsDiagnostic: mocks.diagnostic,
}));

const configPath = 'material_catalog/test_types';
const preferencePath = (teacherId) => 'material_catalog/teacher_test_type_preferences/' + teacherId;
const orderedPins = ['thpt', 'cefr', 'ielts', 'toeic'];
const reorderedPins = ['cefr', 'thpt', 'ielts', 'toeic'];
const snapshot = (value) => ({ val: () => value });
const preference = (teacherId, pinnedTestTypeIds) => ({
  teacherId,
  pinnedTestTypeIds,
  updatedAt: '2026-06-01T00:00:00.000Z',
  updatedBy: teacherId,
});
const configMap = Object.fromEntries(DEFAULT_MATERIAL_TEST_TYPES.map((type) => [type.testTypeId, type]));

function renderOwner(overrides = {}) {
  const trackAction = vi.fn();
  return {
    trackAction,
    ...renderHook(
      (props) => useMaterialsTestTypes({ ...props, trackAction }),
      { initialProps: { teacherId: 'teacher-a', liveConfigEnabled: true, ...overrides } },
    ),
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.get.mockImplementation(async (path) => snapshot(path === configPath ? configMap : null));
  mocks.set.mockResolvedValue(undefined);
});

describe('useMaterialsTestTypes', () => {
  it('resolves live teacher-selectable types and repairs inactive pins in order without writing', async () => {
    const records = { ...configMap, thpt: { ...configMap.thpt, teacherSelectable: false } };
    mocks.get.mockImplementation(async (path) => snapshot(
      path === configPath ? records : preference('teacher-a', orderedPins),
    ));
    const { result, trackAction } = renderOwner();

    await waitFor(() => expect(result.current.pinsReady).toBe(true));
    expect(result.current.testTypeConfigs.map((type) => type.testTypeId)).not.toContain('thpt');
    expect(result.current.pinnedTestTypeIds).toEqual(['cefr', 'ielts', 'toeic', 'toefl']);
    expect(mocks.get.mock.calls).toEqual([[configPath], [preferencePath('teacher-a')]]);
    expect(mocks.diagnostic).toHaveBeenCalledWith('test_type_preference_resolved', expect.objectContaining({
      source: 'teacher-preference-repaired', warning: 'inactive-preference-replaced',
    }));
    expect(mocks.set).not.toHaveBeenCalled();
    expect(trackAction).not.toHaveBeenCalled();
  });

  it('honors an admin catalog with no selectable types', async () => {
    mocks.get.mockResolvedValue(snapshot({ ielts: { ...configMap.ielts, active: false } }));
    const { result } = renderOwner();
    await waitFor(() => expect(result.current.pinsReady).toBe(true));
    expect(result.current.testTypeConfigs).toEqual([]);
    expect(mocks.get).toHaveBeenCalledExactlyOnceWith(configPath);
    expect(mocks.diagnostic).toHaveBeenCalledWith('test_type_config_resolved', expect.objectContaining({
      source: 'live-admin-config', count: 0, fallbackUsed: false,
    }));
  });

  it.each(['empty', 'error'])('uses safe defaults for %s admin config and records the reason', async (mode) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      if (mode === 'error') mocks.get.mockRejectedValueOnce(new Error('permission_denied'));
      else mocks.get.mockResolvedValueOnce(snapshot(null));
      const { result } = renderOwner();
      await waitFor(() => expect(result.current.pinsReady).toBe(true));
      expect(result.current.testTypeConfigs).toBe(DEFAULT_MATERIAL_TEST_TYPES);
      expect(mocks.diagnostic).toHaveBeenCalledWith(
        mode === 'error' ? 'test_type_config_load_failed' : 'test_type_config_resolved',
        expect.objectContaining(mode === 'error'
          ? { fallbackUsed: true, message: 'permission_denied' }
          : { fallbackUsed: true, source: 'fallback-default-empty' }),
      );
    } finally {
      warn.mockRestore();
    }
  });

  it('scopes pending reads, ready pins, and the open dialog to the account', async () => {
    let finishA;
    mocks.get.mockImplementation(async (path) => {
      if (path === configPath) return snapshot(configMap);
      if (path === preferencePath('teacher-a')) return new Promise((resolve) => { finishA = resolve; });
      return snapshot(null);
    });
    const { result, rerender, trackAction } = renderOwner();
    await waitFor(() => expect(finishA).toBeDefined());
    act(() => result.current.openPreferences());
    expect(result.current.preferencesOpen).toBe(true);
    await act(() => result.current.savePreferences(orderedPins));
    expect(mocks.set).not.toHaveBeenCalled();

    rerender({ teacherId: 'teacher-b', liveConfigEnabled: true });
    expect(result.current.preferencesOpen).toBe(false);
    expect(result.current.pinnedTestTypeIds).toBeNull();
    await act(async () => finishA(snapshot(preference('teacher-a', orderedPins))));
    await waitFor(() => expect(result.current.pinsReady).toBe(true));
    expect(result.current.pinnedTestTypeIds).toBeNull();
    expect(trackAction.mock.calls.map(([name]) => name)).toEqual([
      'openTestTypePreferences',
      'teacher_materials_test_type_preferences_opened',
    ]);
  });

  it('requires a successful retry before saving after a preference read failure', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.get.mockResolvedValueOnce(snapshot(configMap));
    mocks.get.mockRejectedValueOnce(new Error('Preference read failed'));
    mocks.get.mockResolvedValueOnce(snapshot(preference('teacher-a', orderedPins)));
    try {
      const { result } = renderOwner();
      await waitFor(() => expect(result.current.pinReadFailed).toBe(true));

      act(() => result.current.openPreferences());
      expect(result.current.pinsReady).toBe(false);
      await act(() => result.current.savePreferences(reorderedPins));
      expect(mocks.set).not.toHaveBeenCalled();

      act(() => result.current.cancelPreferences());
      act(() => result.current.openPreferences());
      await waitFor(() => expect(result.current.pinnedTestTypeIds).toEqual(orderedPins));
      expect(result.current.pinsReady).toBe(true);
      expect(mocks.get.mock.calls).toEqual([
        [configPath], [preferencePath('teacher-a')], [preferencePath('teacher-a')],
      ]);
    } finally {
      warn.mockRestore();
    }
  });


  it('keeps failed saves retryable and tracks only the committed pin order', async () => {
    mocks.get.mockResolvedValueOnce(snapshot(configMap));
    mocks.get.mockResolvedValueOnce(snapshot(preference('teacher-a', orderedPins)));
    const { result, trackAction } = renderOwner();
    await waitFor(() => expect(result.current.pinnedTestTypeIds).toEqual(orderedPins));
    act(() => result.current.openPreferences());

    mocks.set.mockRejectedValueOnce(new Error('Write denied'));
    await act(() => result.current.savePreferences(reorderedPins));
    expect(result.current.preferencesOpen).toBe(true);
    expect(result.current.pinnedTestTypeIds).toEqual(orderedPins);
    expect(trackAction).not.toHaveBeenCalledWith('saveTestTypePreferences', expect.anything());
    expect(mocks.error).toHaveBeenCalledWith('Write denied');

    await act(() => result.current.savePreferences(reorderedPins));
    expect(mocks.set).toHaveBeenLastCalledWith(preferencePath('teacher-a'), expect.objectContaining({
      teacherId: 'teacher-a', updatedBy: 'teacher-a', pinnedTestTypeIds: reorderedPins,
    }));
    expect(result.current.pinnedTestTypeIds).toEqual(reorderedPins);
    expect(result.current.preferencesOpen).toBe(false);
    expect(trackAction).toHaveBeenCalledWith('saveTestTypePreferences', { pinnedCount: 4 });
    expect(trackAction).toHaveBeenCalledWith('teacher_materials_test_type_preferences_saved', { pinnedCount: 4 });
    expect(mocks.success).toHaveBeenCalledOnce();
  });

  it('ignores the completion of a save after the teacher signs out', async () => {
    let finishSave;
    mocks.set.mockImplementationOnce(() => new Promise((resolve) => { finishSave = resolve; }));
    const { result, rerender, trackAction } = renderOwner({ liveConfigEnabled: false });
    await waitFor(() => expect(result.current.pinsReady).toBe(true));
    expect(mocks.get).toHaveBeenCalledExactlyOnceWith(preferencePath('teacher-a'));
    act(() => result.current.openPreferences());
    let pending;
    act(() => { pending = result.current.savePreferences(reorderedPins); });
    await waitFor(() => expect(finishSave).toBeDefined());

    rerender({ teacherId: undefined, liveConfigEnabled: false });
    await act(async () => {
      finishSave();
      await pending;
    });
    expect(result.current.preferencesOpen).toBe(false);
    expect(result.current.pinnedTestTypeIds).toBeNull();
    expect(trackAction).not.toHaveBeenCalledWith('saveTestTypePreferences', expect.anything());
    expect(mocks.success).not.toHaveBeenCalled();
  });
});

describe('matchesActiveTestType', () => {
  it('matches the assessment aliases and metadata used by the page filter', () => {
    expect(matchesActiveTestType({ metadata: { testType: 'TOFEL' } }, 'toefl')).toBe(true);
    expect(matchesActiveTestType({ primaryTestTypeId: 'THCS-THPT' }, 'thcs')).toBe(true);
    expect(matchesActiveTestType({ testTypeIds: ['ielts'] }, 'toeic')).toBe(false);
    expect(matchesActiveTestType({}, null)).toBe(true);
  });
});
