import React from 'react';
import { AdminLayout } from '../components/navigation';
import { useAuth } from '../hooks/useAuth';
import { useNavigation } from '../hooks/useNavigation';
import type { RouteName } from '../constants/routes';
import { AdminMaterialsWorkspace } from './admin-materials/AdminMaterialsWorkspace';

const PAGE_ROUTES: Readonly<Record<string, RouteName>> = {
    dashboard: 'ADMIN_DASHBOARD',
    materials: 'ADMIN_MATERIALS',
    users: 'ADMIN_USERS',
    courses: 'ADMIN_COURSES',
    classes: 'ADMIN_CLASSES',
    sessions: 'ADMIN_SESSIONS',
    settings: 'ADMIN_SETTINGS',
    backup: 'ADMIN_BACKUP',
    reports: 'ADMIN_REPORTS',
};

const AdminMaterialsPage: React.FC = () => {
    const { profile, logout } = useAuth();
    const { navigateTo } = useNavigation('admin');

    const handleNavigate = (page: string) => {
        const route = PAGE_ROUTES[page];
        if (route) {
            navigateTo(route, {}, { reason: `admin_nav_${page}` });
        }
    };

    const handleLogout = async () => {
        await logout();
        navigateTo('LOGIN', {}, { reason: 'admin_logout', replace: true });
    };

    return (
        <AdminLayout
            pageTitle="Materials & Reviews"
            currentPage="materials"
            onNavigate={handleNavigate}
            onLogout={() => {
                void handleLogout();
            }}
            userRole={profile?.role}
        >
            <AdminMaterialsWorkspace />
        </AdminLayout>
    );
};

export default AdminMaterialsPage;
