/**
 * EmptyState Component
 *
 * Displays a Warm-Matte empty state with SVG icon (or optional custom emoji),
 * title, description, and optional action button.
 */

import type { ReactNode } from 'react';
import { IconInbox, IconUserPlus } from '@tabler/icons-react';
import './admin-warm-matte.css';

export interface EmptyStateProps {
    emoji?: string;
    title: string;
    description?: string;
    actionLabel?: string;
    actionIcon?: ReactNode;
    onAction?: () => void;
    showAction?: boolean;
}

export function EmptyState({
    emoji,
    title,
    description,
    actionLabel,
    actionIcon = <IconUserPlus size={16} aria-hidden="true" />,
    onAction,
    showAction = false,
}: EmptyStateProps) {
    return (
        <div
            className="admin-wm-root admin-wm-empty"
            style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '3.5rem 1.5rem',
            }}
        >
            <div
                aria-hidden="true"
                style={{
                    width: '56px',
                    height: '56px',
                    borderRadius: '14px',
                    background: 'var(--admin-subtle)',
                    border: '1px solid var(--admin-border)',
                    color: 'var(--admin-accent)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    marginBottom: '1rem',
                    fontSize: emoji ? '1.75rem' : undefined,
                }}
            >
                {emoji ?? <IconInbox size={26} stroke={1.6} aria-hidden="true" />}
            </div>

            <h3
                className="admin-wm-heading"
                style={{
                    fontSize: '1.125rem',
                    marginBottom: description ? '0.45rem' : '1.25rem',
                }}
            >
                {title}
            </h3>

            {description && (
                <p
                    className="admin-wm-muted"
                    style={{
                        maxWidth: '420px',
                        margin: '0 auto 1.25rem',
                        lineHeight: 1.5,
                    }}
                >
                    {description}
                </p>
            )}

            {showAction && actionLabel && onAction && (
                <button
                    type="button"
                    className="admin-wm-btn admin-wm-btn--primary"
                    onClick={onAction}
                >
                    {actionIcon}
                    <span>{actionLabel}</span>
                </button>
            )}
        </div>
    );
}
