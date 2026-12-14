import type { CSSProperties } from 'react';
import { Button } from '../modern';

export interface HomeworkAlertItem {
    id: string;
    tone: 'info' | 'warning' | 'danger' | 'success';
    title: string;
    message: string;
    actionLabel?: string;
    onAction?: () => void;
}

interface HomeworkAlertBannerProps {
    alerts: HomeworkAlertItem[];
}

const toneStyles: Record<HomeworkAlertItem['tone'], CSSProperties> = {
    info: {
        background: 'rgba(63, 106, 88, 0.065)',
        border: '1px solid rgba(63, 106, 88, 0.14)',
        borderInlineStart: '2px solid #3f6a58',
        color: '#263d31',
    },
    warning: {
        background: 'rgba(180, 120, 12, 0.075)',
        border: '1px solid rgba(140, 74, 47, 0.16)',
        borderInlineStart: '2px solid #8c4a2f',
        color: '#8c4a2f',
    },
    danger: {
        background: 'rgba(184, 50, 39, 0.07)',
        border: '1px solid rgba(154, 61, 52, 0.16)',
        borderInlineStart: '2px solid #9a3d34',
        color: '#9a3d34',
    },
    success: {
        background: 'rgba(63, 106, 88, 0.065)',
        border: '1px solid rgba(63, 106, 88, 0.14)',
        borderInlineStart: '2px solid #3f6a58',
        color: '#263d31',
    },
};

function HomeworkAlertBanner({ alerts }: HomeworkAlertBannerProps) {
    if (alerts.length === 0) {
        return null;
    }

    return (
        <div
            style={{
                display: 'grid',
                gap: '0.625rem',
                marginBottom: '0.25rem',
            }}
        >
            {alerts.map((alert) => (
                <div
                    key={alert.id}
                    style={{
                        ...toneStyles[alert.tone],
                        borderRadius: '10px',
                        padding: '0.75rem 1rem',
                        display: 'flex',
                        gap: '0.875rem',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        flexWrap: 'wrap',
                    }}
                >
                    <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 650, fontSize: '0.875rem', marginBottom: '0.15rem' }}>{alert.title}</div>
                        <div style={{ fontSize: '0.825rem', lineHeight: 1.45, opacity: 0.92 }}>{alert.message}</div>
                    </div>
                    {alert.actionLabel && alert.onAction ? (
                        <Button
                            variant="outline"
                            size="sm"
                            onClick={alert.onAction}
                        >
                            {alert.actionLabel}
                        </Button>
                    ) : null}
                </div>
            ))}
        </div>
    );
}

export default HomeworkAlertBanner;
