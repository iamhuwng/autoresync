import { get, ref } from 'firebase/database';
import { database } from '../firebase';
import type { ListeningV2PublishedMaterialKind } from '../../types/listeningV2.types';

export function pinnedListeningV2Launch(
  id: string,
  listeningV2VersionId: string,
  title: string,
  materialKind: ListeningV2PublishedMaterialKind = 'listening-v2-part',
) {
  return {
    id,
    listeningV2VersionId,
    title,
    engine: 'listening-v2',
    materialKind,
    skill: 'Listening',
    testType: 'IELTS',
  };
}

export async function readPublicListeningV2PartLaunch(id: string) {
  const data = await get(ref(database, `listening_v2/material_metadata/${id}`))
    .then((snapshot) => snapshot.val())
    .catch(() => null);
  if (data?.materialKind !== 'listening-v2-part' || data.visibility !== 'public' || data.state !== 'published' ||
      typeof data.latestVersionId !== 'string' || typeof data.title !== 'string') return null;
  return pinnedListeningV2Launch(id, data.latestVersionId, data.title, 'listening-v2-part');
}
