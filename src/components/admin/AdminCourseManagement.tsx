import React from 'react';
import { AdminAcademicsWorkspace } from '../../pages/admin-academics/AdminAcademicsWorkspace';

export interface AdminCourseManagementProps {
    readonly currentUserId?: string;
}

export const AdminCourseManagement: React.FC<AdminCourseManagementProps> = () => {
    return <AdminAcademicsWorkspace defaultTab="courses" />;
};

export default AdminCourseManagement;
