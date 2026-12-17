import { useRoutes } from 'react-router-dom';
import { studentRoutes } from './studentRoutes.tsx';

export { preloadStudentRoute } from './studentRoutes.tsx';

export default function StudentRoleRoutes() {
  // The app boundary owns route loading. Keeping a second boundary here made
  // one navigation pass through the global spinner and then this skeleton.
  return useRoutes(studentRoutes);
}
