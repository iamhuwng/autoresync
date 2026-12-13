import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { get, ref, set } from 'firebase/database';
import { toast } from '../../components/modern/ToastNotification';
import { database } from '../../services/firebase';
import {
  createMaterialTestTypeConfigRepository,
  DEFAULT_MATERIAL_TEST_TYPES,
  sortMaterialTestTypesByDisplayOrder,
} from '../../services/materialCatalog/testTypeConfig.service';
import {
  createTeacherTestTypePreferenceRepository,
  getPinnedTestTypesForTeacher,
  savePinnedTestTypesForTeacher,
} from '../../services/materialCatalog/teacherTestTypePreferences.service';
import {
  getTeacherMaterialsDiagnosticTime,
  getTeacherMaterialsElapsedMs,
  logTeacherMaterialsDiagnostic,
} from '../../utils/teacherMaterialsDiagnostics';

const adapter = {
  async read(path) {
    return (await get(ref(database, path))).val();
  },
  write(path, value) {
    return set(ref(database, path), value);
  },
};

const configRepository = createMaterialTestTypeConfigRepository(adapter);
const preferenceRepository = createTeacherTestTypePreferenceRepository(adapter);

async function loadConfigs(isCurrent) {
  const startedAt = getTeacherMaterialsDiagnosticTime();
  try {
    const records = await configRepository.listTestTypes();
    if (!isCurrent()) return DEFAULT_MATERIAL_TEST_TYPES;

    const configs = sortMaterialTestTypesByDisplayOrder(
      records.filter((record) => record.active && record.teacherSelectable),
    );
    const fallbackUsed = records.length === 0;
    logTeacherMaterialsDiagnostic('test_type_config_resolved', {
      source: fallbackUsed ? 'fallback-default-empty' : 'live-admin-config',
      count: fallbackUsed ? DEFAULT_MATERIAL_TEST_TYPES.length : configs.length,
      fallbackUsed,
      ...(fallbackUsed && { caveat: 'material_catalog/test_types empty' }),
      durationMs: getTeacherMaterialsElapsedMs(startedAt),
    });
    return fallbackUsed ? DEFAULT_MATERIAL_TEST_TYPES : configs;
  } catch (error) {
    if (isCurrent()) {
      logTeacherMaterialsDiagnostic('test_type_config_load_failed', {
        message: error instanceof Error ? error.message : String(error),
        fallbackUsed: true,
        durationMs: getTeacherMaterialsElapsedMs(startedAt),
      });
      console.warn('Failed to load Test Type config:', error);
    }
    return DEFAULT_MATERIAL_TEST_TYPES;
  }
}

async function loadPins(teacherId, testTypeConfigs, isCurrent) {
  const startedAt = getTeacherMaterialsDiagnosticTime();
  try {
    const result = await getPinnedTestTypesForTeacher(teacherId, {
      activeTestTypes: testTypeConfigs,
      preferenceRepository,
    });
    if (!isCurrent()) return null;

    logTeacherMaterialsDiagnostic('test_type_preference_resolved', {
      source: result.source,
      warning: result.warning,
      pinnedCount: result.testTypes.length,
      fallbackUsed: result.source !== 'teacher-preference',
      durationMs: getTeacherMaterialsElapsedMs(startedAt),
    });
    if (result.source === 'teacher-preference' || result.source === 'teacher-preference-repaired') {
      return { ids: result.testTypes.map((testType) => testType.testTypeId) };
    }
  } catch (error) {
    if (isCurrent()) {
      logTeacherMaterialsDiagnostic('test_type_preference_load_failed', {
        message: error instanceof Error ? error.message : String(error),
        durationMs: getTeacherMaterialsElapsedMs(startedAt),
      });
      console.warn('Failed to load Test Type preferences:', error);
    }
    return { error: true };
  }
  return { ids: null };
}

export function useMaterialsTestTypes({ teacherId, role, liveConfigEnabled, trackAction }) {
  const scope = useMemo(() => ({ teacherId, liveConfigEnabled }), [teacherId, liveConfigEnabled]);
  const currentScope = useRef(null);
  const [loadedConfig, setLoadedConfig] = useState(null);
  const [loadedPins, setLoadedPins] = useState(null);
  const [dialog, setDialog] = useState(null);

  // Invalidate pending actions at commit, before the next account's passive reads.
  useLayoutEffect(() => {
    currentScope.current = scope;
    return () => { currentScope.current = null; };
  }, [scope]);

  useEffect(() => {
    if (!scope.teacherId) return undefined;
    let cancelled = false;
    const isCurrent = () => !cancelled && currentScope.current === scope;
    async function load() {
      const configs = scope.liveConfigEnabled ? await loadConfigs(isCurrent) : DEFAULT_MATERIAL_TEST_TYPES;
      if (!isCurrent()) return;
      setLoadedConfig({ scope, configs });
      const result = await loadPins(scope.teacherId, configs, isCurrent);
      if (isCurrent()) setLoadedPins({ scope, ...result });
    }
    void load();
    return () => { cancelled = true; };
  }, [scope]);

  const testTypeConfigs = loadedConfig?.scope === scope ? loadedConfig.configs : DEFAULT_MATERIAL_TEST_TYPES;
  const currentPins = loadedPins?.scope === scope ? loadedPins : null;
  const pinsReady = Boolean(currentPins && !currentPins.error);
  const pinReadFailed = Boolean(currentPins?.error);
  const pinnedTestTypeIds = currentPins?.ids ?? null;
  const preferencesOpen = dialog?.scope === scope;

  function openPreferences() {
    if (!teacherId || preferencesOpen) return;
    const metadata = { source: 'teacher_profile' };
    trackAction('openTestTypePreferences', metadata);
    trackAction('teacher_materials_test_type_preferences_opened', metadata);
    setDialog({ scope });
    if (pinReadFailed) {
      setLoadedPins(null);
      const isCurrent = () => currentScope.current === scope;
      void loadPins(teacherId, testTypeConfigs, isCurrent).then((result) => {
        if (isCurrent()) setLoadedPins({ scope, ...result });
      });
    }
  }

  function cancelPreferences() {
    if (!preferencesOpen) return;
    trackAction('cancelTestTypePreferenceModal', undefined);
    setDialog(null);
  }

  async function savePreferences(ids) {
    if (!teacherId || !preferencesOpen || !pinsReady || currentScope.current !== scope) return;
    let preference;
    try {
      preference = await savePinnedTestTypesForTeacher(
        teacherId,
        ids,
        { uid: teacherId, role: role || 'teacher' },
        { activeTestTypes: testTypeConfigs, preferenceRepository },
      );
    } catch (error) {
      if (currentScope.current === scope) {
        toast.error(error instanceof Error ? error.message : 'Failed to save Test Type preferences.');
      }
      return;
    }
    if (currentScope.current !== scope) return;

    const metadata = { pinnedCount: preference.pinnedTestTypeIds.length };
    setLoadedPins({ scope, ids: preference.pinnedTestTypeIds });
    setDialog((current) => current === dialog ? null : current);
    trackAction('saveTestTypePreferences', metadata);
    trackAction('teacher_materials_test_type_preferences_saved', metadata);
    toast.success('Saved Test Type preferences.');
  }

  return {
    testTypeConfigs,
    pinnedTestTypeIds,
    preferencesOpen,
    pinsReady,
    pinReadFailed,
    openPreferences,
    cancelPreferences,
    savePreferences,
  };
}

const normalizeToken = (value) => String(value ?? '').trim().toLowerCase();

function appendTokens(tokens, value) {
  if (Array.isArray(value)) {
    value.forEach((item) => appendTokens(tokens, item));
    return;
  }
  const normalized = normalizeToken(value);
  if (!normalized) return;
  tokens.add(normalized);
  normalized.split(/[^a-z0-9]+/i).filter(Boolean).forEach((part) => tokens.add(part));
}

export function matchesActiveTestType(material, activeTestTypeId, testTypeConfigs = DEFAULT_MATERIAL_TEST_TYPES) {
  if (!activeTestTypeId) return true;

  const activeId = normalizeToken(activeTestTypeId);
  const config = testTypeConfigs.find((testType) => normalizeToken(testType.testTypeId) === activeId);
  const activeTokens = new Set();
  for (const value of [activeId, config?.canonicalKey, config?.label, config?.shortLabel, config?.aliases]) {
    appendTokens(activeTokens, value);
  }

  const materialTokens = new Set();
  for (const source of [material, material?.metadata]) {
    for (const value of [source?.primaryTestTypeId, source?.testTypeIds, source?.testType]) {
      appendTokens(materialTokens, value);
    }
  }
  return [...materialTokens].some((token) => activeTokens.has(token));
}
