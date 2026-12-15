/**
 * LoadingState Component
 *
 * Displays a Warm-Matte loading spinner with an accessible status message.
 */

import './admin-warm-matte.css';

export interface LoadingStateProps {
    message?: string;
}

export function LoadingState({ message = 'Loading...' }: LoadingStateProps) {
    return (
        <div
            className="admin-wm-root"
            role="status"
            aria-live="polite"
            style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '10px',
                padding: '3rem 1.5rem',
            }}
        >
            <span
                className="admin-wm-spinner"
                aria-hidden="true"
                style={{ width: '36px', height: '36px', borderWidth: '3px' }}
            />
            <span className="admin-wm-muted" style={{ fontWeight: 600 }}>
                {message}
            </span>
        </div>
    );
}
