import React from 'react';
import { IconShield } from '@tabler/icons-react';
import { useDocumentTitle } from '../../core/platform';
import '../admin/admin-warm-matte.css';

export interface AdminTopBarProps {
    pageTitle: string;
    userRole?: string;
}

/**
 * AdminTopBar - Top bar for admin pages
 *
 * Warm-Matte Teacher-View-aligned header bar:
 * - Georgia serif page title in Botanical Charcoal
 * - Accessible role badge with SVG icon (no emoji, no glassmorphism)
 * - Syncs browser document title via platform hook
 */
export const AdminTopBar: React.FC<AdminTopBarProps> = ({
    pageTitle,
    userRole,
}) => {
    useDocumentTitle(pageTitle);

    return (
        <div
            className="admin-wm-root"
            style={{
                minHeight: '48px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '1rem',
                flexWrap: 'wrap',
            }}
        >
            <div style={{ minWidth: 0 }}>
                <h2
                    className="admin-wm-heading"
                    style={{
                        fontSize: '1.375rem',
                        lineHeight: 1.25,
                    }}
                >
                    {pageTitle}
                </h2>
            </div>

            {userRole === 'super_admin' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                    <span className="admin-wm-badge admin-wm-badge--sage">
                        <IconShield size={14} stroke={1.9} aria-hidden="true" />
                        <span>Super Admin</span>
                    </span>
                </div>
            )}
        </div>
    );
};
