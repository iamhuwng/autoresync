import type { RouteName } from '../../constants/routes';

export const ADMIN_SECTION_ROUTES = {
  dashboard: 'ADMIN_OVERVIEW',
  materials: 'ADMIN_MATERIALS',
  users: 'ADMIN_PEOPLE',
  courses: 'ADMIN_COURSES',
  classes: 'ADMIN_ACADEMICS',
  sessions: 'ADMIN_SESSIONS',
  settings: 'ADMIN_SETTINGS',
  backup: 'ADMIN_BACKUP',
  reports: 'ADMIN_HEALTH',
} as const satisfies Record<string, RouteName>;

export type AdminSectionKey = keyof typeof ADMIN_SECTION_ROUTES;
export type AdminSectionRouteName = (typeof ADMIN_SECTION_ROUTES)[AdminSectionKey];

export function resolveAdminSectionRoute(page: string): AdminSectionRouteName | null {
  if (Object.prototype.hasOwnProperty.call(ADMIN_SECTION_ROUTES, page)) {
    return ADMIN_SECTION_ROUTES[page as AdminSectionKey];
  }
  return null;
}
