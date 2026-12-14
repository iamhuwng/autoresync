import { CourseDialogFeedback } from '../course/CourseDialogFeedback';
import { useFeatureTracking } from '../../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../../config/featureRegistry';
/**
 * Module Session Modal
 *
 * Modal for starting a session from a module with pre-filled context.
 */

import { useState, useEffect } from 'react';
import { NativeDialog } from '../assignment/NativeDialog';
import { toast } from '../modern/ToastNotification';
import '../course/CourseSubsurfaces.css';
import { useNavigation } from '../../hooks/useNavigation';
import { getMaterialsByModule } from '../../services/materialLinkManager';
import { useAuth } from '../../hooks/useAuth';
// @ts-ignore - JS service
import queryOptimizer from '../../services/firebaseQueryOptimizer';
// @ts-ignore - sessionManager is JS
import { createSession, SessionMode } from '../../services/sessionManager';

interface Material {
  id: string;
  title: string;
  type: 'reading' | 'listening' | 'writing' | 'speaking' | 'THCS-THPT' | string;
}

interface ModuleSessionModalProps {
  opened: boolean;
  onClose: () => void;
  courseId: string;
  courseName: string;
  classId?: string; // Optional - if not provided, defaults to "open" access
  className?: string;
  moduleId: string;
  moduleName: string;
  materials?: Material[]; // Optional - will be fetched if not provided
  onCreateSession?: (sessionData: SessionData) => Promise<void>; // Optional - uses internal handler if not provided
}

export interface SessionData {
  materialId: string;
  materialTitle: string;
  materialType: string;
  courseId: string;
  courseName: string;
  classId?: string; // Optional
  className?: string; // Optional
  moduleId: string;
  moduleName: string;
  accessType: 'class-only' | 'open';
  duration: number; // in minutes
}

export function ModuleSessionModal({
  opened,
  onClose,
  courseId,
  courseName,
  classId,
  className,
  moduleId,
  moduleName,
  materials: providedMaterials,
  onCreateSession,
}: ModuleSessionModalProps) {
  const { trackAction } = useFeatureTracking(FEATURE_IDS.courses, { trackPageView: false });
  const { navigateTo } = useNavigation('teacher');
  const { user } = useAuth();
  const [materials, setMaterials] = useState<Material[]>(providedMaterials || []);
  const [selectedMaterial, setSelectedMaterial] = useState<string>('');
  const [accessType, setAccessType] = useState<'class-only' | 'open'>(classId ? 'class-only' : 'open');
  const [duration, setDuration] = useState<string>('30');
  const [loading, setLoading] = useState(false);
  const [fetchingMaterials, setFetchingMaterials] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Fetch materials if not provided
  useEffect(() => {
    let current = true;
    setMaterials(providedMaterials || []);
    setFetchingMaterials(false);
    const fetchMaterials = async () => {
      if (providedMaterials && providedMaterials.length > 0) {
        return; // Already have materials
      }

      if (!opened || !moduleId) return;

      setFetchingMaterials(true);
      try {
        const moduleMaterials = await getMaterialsByModule(moduleId);

        // Fetch test metadata for each material
        const enrichedMaterials: Material[] = await Promise.all(
          moduleMaterials
            .filter((m) => m.materialKind !== 'book-delivery' && m.materialKind !== 'listening-v2-part')
            .map(async (m) => {
              const test = await queryOptimizer.getTest(m.materialId);
              // Phase 3 Task 5.4: Handle THCS test metadata
              const isThcs = test?.testType === 'THCS-THPT';
              return {
                id: m.materialId,
                title: isThcs
                  ? test?.metadata?.title || 'Untitled THCS Test'
                  : test?.title || 'Unknown Material',
                type: isThcs ? 'THCS-THPT' : test?.type || 'reading',
              };
            }),
        );

        if (current) setMaterials(enrichedMaterials);
      } catch (err) {
        console.error('Failed to fetch materials:', err);
        if (current) setError('Failed to load materials for this module');
      } finally {
        if (current) setFetchingMaterials(false);
      }
    };

    fetchMaterials();
    return () => {
      current = false;
    };
  }, [opened, moduleId, providedMaterials]);

  // Reset form when modal opens
  useEffect(() => {
    if (opened) {
      setSelectedMaterial('');
      setAccessType(classId ? 'class-only' : 'open');
      setDuration('30');
      setError(null);
    }
  }, [opened, classId, moduleId]);

  const handleCreateSession = async () => {
    if (!selectedMaterial) {
      setError('Please select a material');
      return;
    }

    const material = materials.find((m) => m.id === selectedMaterial);
    if (!material) {
      setError('Selected material not found');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      trackAction('startModuleSession');
      const sessionData: SessionData = {
        materialId: selectedMaterial,
        materialTitle: material.title,
        materialType: material.type,
        courseId,
        courseName,
        classId,
        className,
        moduleId,
        moduleName,
        accessType,
        duration: parseInt(duration, 10),
      };

      // Use custom callback if provided, otherwise create session and navigate
      if (onCreateSession) {
        await onCreateSession(sessionData);
      } else {
        // Default behavior: create session using sessionManager
        const result = await createSession({
          testId: selectedMaterial,
          mode: SessionMode.TEST,
          settings: {
            duration: parseInt(duration, 10),
            accessType,
          },
          classId: classId || null,
          courseId,
          moduleId,
          createdBy: user?.uid, // FIX: Add user UID for session ownership tracking
        });

        if (result.success && result.sessionCode) {
          // Navigate to session page
          toast.success('Session created.');
          navigateTo(
            'TEACHER_LOBBY',
            { sessionCode: result.sessionCode },
            { reason: 'start_module_session' },
          );
        } else {
          throw new Error(result.error || 'Failed to create session');
        }
      }

      onClose();
    } catch (err) {
      toast.error('Failed to create session.');
      setError(err instanceof Error ? err.message : 'Failed to create session');
    } finally {
      setLoading(false);
    }
  };

  return (
    <NativeDialog
      opened={opened}
      onClose={onClose}
      busy={loading}
      title="Start Module Session"
      className="teacher-modal-dialog"
    >
      <CourseDialogFeedback />
      <div className="course-subsurface">
        <div className="course-panel">
          <strong>{courseName}</strong>
          {className && <span>{className}</span>}
          {moduleName}
        </div>
        {fetchingMaterials ? (
          <p role="status">Loading materials...</p>
        ) : (
          <label>
            Select Material
            <select value={selectedMaterial} onChange={(e) => setSelectedMaterial(e.target.value)}>
              <option value="">
                {materials.length ? 'Choose a material' : 'No materials available'}
              </option>
              {materials.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.title} ({m.type})
                </option>
              ))}
            </select>
          </label>
        )}
        <fieldset>
          <legend>Session Access</legend>
          {classId && (
            <label>
              <input
                type="radio"
                name="access"
                checked={accessType === 'class-only'}
                onChange={() => setAccessType('class-only')}
              />
              Class Only
            </label>
          )}
          <label>
            <input
              type="radio"
              name="access"
              checked={accessType === 'open'}
              onChange={() => setAccessType('open')}
            />
            Open to All
          </label>
        </fieldset>
        <label>
          Session Duration
          <select value={duration} onChange={(e) => setDuration(e.target.value)}>
            {[15, 30, 45, 60, 90, 120].map((n) => (
              <option key={n} value={n}>
                {n} minutes
              </option>
            ))}
          </select>
        </label>
        {error && <div role="alert">{error}</div>}
        <div className="teacher-confirm-dialog__actions">
          <button disabled={loading} onClick={onClose}>
            Cancel
          </button>
          <button
            disabled={loading || fetchingMaterials || !selectedMaterial}
            className="is-primary"
            onClick={handleCreateSession}
          >
            Create Session
          </button>
        </div>
      </div>
    </NativeDialog>
  );
}
