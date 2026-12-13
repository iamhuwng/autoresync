import { get, ref, remove, set, update } from 'firebase/database';
import { database } from '../../services/firebase';

export const readingMaterialsRepository = {
  async read(path) {
    const snapshot = await get(ref(database, path));
    return snapshot.val();
  },
  async write(path, value) {
    await set(ref(database, path), value);
  },
  async remove(path) {
    await remove(ref(database, path));
  },
  async update(updates) {
    await update(ref(database), updates);
  },
};
