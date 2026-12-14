import React, { useRef } from 'react';
import { useDialogToastTarget } from '../modern/ToastNotification';

export interface TeacherDialogToastHostProps {
    readonly active?: boolean;
}

/**
 * Native <dialog> opened via showModal() lives in the browser top layer above the
 * page-level ToastContainer. Mounting this host inside an open dialog keeps
 * shared toast announcements visible and interactive above the backdrop.
 */
export const TeacherDialogToastHost: React.FC<TeacherDialogToastHostProps> = ({
    active = true,
}) => {
    const hostRef = useRef<HTMLDivElement | null>(null);
    useDialogToastTarget(hostRef, active);
    return <div className="tm-dialog-toast-host" ref={hostRef} />;
};

export default TeacherDialogToastHost;
