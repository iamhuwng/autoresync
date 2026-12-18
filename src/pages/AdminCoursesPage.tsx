import React from 'react';
import { AdminLayout } from '../components/navigation';
import { resolveAdminSectionRoute } from '../components/navigation/adminSectionRoutes';
import { useAuth } from '../hooks/useAuth';
import { useAppNavigate } from '../hooks/useAppNavigate';
import { AdminAcademicsWorkspace } from './admin-academics/AdminAcademicsWorkspace';

const AdminCoursesPage: React.FC = () => {
    const { profile, logout } = useAuth();
    const { navigateTo } = useAppNavigate();

    const handleNavigate = (page: string) => {
        const route = resolveAdminSectionRoute(page);
        if (route) {
            navigateTo(route);
        }
    };

    const handleLogout = async () => {
        await logout();
        navigateTo('LOGIN', undefined, { replace: true });
    };

    return (
        <AdminLayout
            pageTitle="Classes & Courses"
            currentPage="courses"
            onNavigate={handleNavigate}
            onLogout={() => {
                void handleLogout();
            }}
            userRole={profile?.role}
        >
            <AdminAcademicsWorkspace defaultTab="courses" />
        </AdminLayout>
    );
};

export default AdminCoursesPage;
