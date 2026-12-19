import { useEffect, useState } from 'react';
import { get, ref } from 'firebase/database';
import { useLocation, useNavigate } from 'react-router-dom';
import { buildRoute } from '../constants/routes';
import { useAuth } from '../hooks/useAuth';
import { database } from '../services/firebase';
import { externalAudioAuthoringOptedIn } from '../services/externalAudioClient';
import type { ListeningAuthoringDraftRecord } from '../features/assessment/listening/types/listeningAuthoring.types';
import ListeningTestBuilder from '../skills/listening/builders/ListeningTestBuilder';
import WritingTestBuilder from './WritingTestBuilder';
import RetiredMaterialNoticePage from './RetiredMaterialNoticePage';

export const ExistingMaterialEditRedirect = ({ materialId }: { materialId: string }) => {
  const navigate = useNavigate();

  useEffect(() => {
    navigate(buildRoute('TEACHER_MATERIALS'), {
      replace: true,
      state: { editMaterialId: materialId, editSource: 'material-profile' },
    });
  }, [materialId, navigate]);

  return null;
};

const ListeningDraftResumeFallback = ({ draftId }: { draftId: string }) => {
  const { user } = useAuth();
  const uid = user?.uid;
  const [loaded, setLoaded] = useState<{
    id: string;
    ownerId: string;
    draft: ListeningAuthoringDraftRecord | null;
  } | null>(null);

  useEffect(() => {
    if (!uid) return;
    let cancelled = false;
    const saveResult = (draft: ListeningAuthoringDraftRecord | null) => {
      if (!cancelled) setLoaded({ id: draftId, ownerId: uid, draft });
    };
    if (!/^draft-[a-f0-9]{32}$/u.test(draftId)) {
      saveResult(null);
      return;
    }
    get(ref(database, `listening_authoring/drafts/${draftId}`))
      .then((snapshot) => {
        const draft = snapshot.val();
        saveResult(
          draft?.ownerId === uid
          && draft.state === 'active'
          && draft.draftId === draftId
          && Array.isArray(draft.document?.audioSections)
            ? draft
            : null,
        );
      })
      .catch(() => saveResult(null));
    return () => {
      cancelled = true;
    };
  }, [draftId, uid]);

  if (!uid || loaded?.id !== draftId || loaded.ownerId !== uid) {
    return <p role="status">Loading Listening draft…</p>;
  }
  if (!loaded.draft) {
    return <p role="alert">This Listening draft is unavailable.</p>;
  }
  return <ListeningTestBuilder key={draftId} reloadedDraft={loaded.draft} />;
};

export default function TestBuilderRouter() {
  const search = new URLSearchParams(useLocation().search);
  const editMaterialId = search.get('edit');
  const skill = search.get('skill');
  const draftId = search.get('draft');

  if (editMaterialId) return <ExistingMaterialEditRedirect materialId={editMaterialId} />;

  if (skill === 'Listening') {
    if (draftId && !externalAudioAuthoringOptedIn()) {
      return <ListeningDraftResumeFallback draftId={draftId} />;
    }
    return <ListeningTestBuilder />;
  }
  if (skill === 'Writing') return <WritingTestBuilder />;

  return <RetiredMaterialNoticePage audience="teacher" retiredFeature="material" />;
}
