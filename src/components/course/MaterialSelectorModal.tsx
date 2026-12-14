import { CourseDialogFeedback } from './CourseDialogFeedback';
import { useFeatureTracking } from '../../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../../config/featureRegistry';
import { toast } from '../modern/ToastNotification';
import { useEffect, useState } from 'react';
import { NativeDialog } from '../assignment/NativeDialog';
import { useAuth } from '../../hooks/useAuth';
import queryOptimizer from '../../services/firebaseQueryOptimizer';
import { hasGoogleDriveAudio } from '../../services/retirement/retiredMaterialClassifier';
import './CourseSubsurfaces.css';

interface MaterialSelectorModalProps {
  opened: boolean;
  onClose: () => void;
  onSelect: (materialId: string, type: 'link' | 'copy') => Promise<void>;
}
export const MaterialSelectorModal = ({ opened, onClose, onSelect }: MaterialSelectorModalProps) => {
  const { user } = useAuth();
  return opened && user?.uid ? (
    <Selector key={user.uid} uid={user.uid} opened={opened} onClose={onClose} onSelect={onSelect} />
  ) : null;
};
interface Item {
  id: string;
  title?: string;
  testType?: string;
  type?: string;
  skill?: string;
  metadata?: { title?: string; subject?: string; gradeLevel?: number | string };
  ownerId?: string;
  createdBy?: string;
  isPublic?: boolean;
  isComplete?: boolean;
}
function Selector({ opened, onClose, onSelect, uid }: MaterialSelectorModalProps & { uid: string }) {
  const { trackAction } = useFeatureTracking(FEATURE_IDS.courses, { trackPageView: false });
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState('My Tests');
  const [query, setQuery] = useState('');
  useEffect(() => {
    let active = true;
    setLoading(true);
    setFailed(false);
    queryOptimizer
      .getAllTests()
      .then((rows: Item[]) => {
        if (active) setItems(rows.filter((item) => !hasGoogleDriveAudio(item)));
      })
      .catch(() => {
        if (active) {
          setItems([]);
          setFailed(true);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [retry]);
  const owned = tab === 'My Tests';
  const list = items.filter((item) => {
    const mine = item.ownerId === uid || item.createdBy === uid;
    return (
      (owned ? mine : !mine && item.isPublic === true) &&
      (item.metadata?.title || item.title || '').toLowerCase().includes(query.trim().toLowerCase())
    );
  });
  async function select(id: string, type: 'link' | 'copy') {
    if (busy || (!owned && type === 'copy')) return;
    setBusy(true);
    try {
      trackAction('addMaterial');
      await onSelect(id, type);
      onClose();
    } catch {
      toast.error('Failed to add material.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <NativeDialog
      opened={opened}
      onClose={onClose}
      busy={busy}
      title="Select Material to Add"
      className="teacher-modal-dialog"
    >
      <CourseDialogFeedback />
      <div className="course-subsurface">
        <div className="course-row">
          <input
            type="search"
            aria-label="Search materials"
            placeholder="Search materials..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button type="button" onClick={() => setQuery('')}>
              Clear
            </button>
          )}
        </div>
        <div role="tablist" aria-label="Material source">
          {['My Tests', 'Public Library'].map((name) => (
            <button
              type="button"
              role="tab"
              aria-selected={tab === name}
              tabIndex={tab === name ? 0 : -1}
              key={name}
              onClick={() => {
                trackAction('selectMaterialSource', { name });
                setTab(name);
              }}
              onKeyDown={(event) => {
                if (['ArrowLeft', 'ArrowRight'].includes(event.key)) {
                  event.preventDefault();
                  const next =
                    event.currentTarget.nextElementSibling || event.currentTarget.previousElementSibling;
                  if (next instanceof HTMLButtonElement) {
                    next.focus();
                    next.click();
                  }
                }
              }}
            >
              {name}
            </button>
          ))}
        </div>
        <div role="tabpanel" aria-label={tab} className="course-subsurface">
          {loading ? (
            <p role="status">Loading materials...</p>
          ) : failed ? (
            <div role="alert">
              Cannot load materials. <button onClick={() => setRetry((n) => n + 1)}>Retry</button>
            </div>
          ) : !list.length ? (
            <p>{owned ? 'No tests found' : 'No public materials found'}</p>
          ) : (
            list.map((item) => (
              <article className="course-panel course-picker-item" key={item.id}>
                <div className="course-picker-item__info">
                  <strong>{item.metadata?.title || item.title || 'Untitled'}</strong>
                  <div className="course-row">
                    <span className="course-pill">{item.testType || item.type || 'Test'}</span>
                    {item.metadata?.gradeLevel && (
                      <span className="course-pill">Grade {item.metadata.gradeLevel}</span>
                    )}
                    <span className="course-pill">
                      {item.metadata?.subject || item.skill || 'General'}
                    </span>
                    {item.isComplete === false && <span>Incomplete</span>}
                  </div>
                </div>
                <div className="course-row course-picker-item__actions">
                  <button
                    type="button"
                    className="is-primary"
                    disabled={busy}
                    onClick={() => select(item.id, 'link')}
                  >
                    Link
                  </button>
                  {owned && (
                    <button type="button" disabled={busy} onClick={() => select(item.id, 'copy')}>
                      Copy
                    </button>
                  )}
                </div>
              </article>
            ))
          )}
        </div>
      </div>
    </NativeDialog>
  );
}
