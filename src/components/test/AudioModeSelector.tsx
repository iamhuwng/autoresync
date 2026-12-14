import React from 'react';
import {
    IconAlertTriangle,
    IconHeadphones,
    IconLock,
    IconRadio,
    IconSchool,
} from '@tabler/icons-react';
import type { AudioMode } from '../../types/audio.types';
import '../teacher-ui/TeacherMaterialsModals.css';

export interface AudioModeSelectorProps {
    /** Currently selected mode (undefined = not selected) */
    value: AudioMode | undefined;
    /** Callback when mode is selected */
    onChange: (mode: AudioMode) => void;
    /** Whether selection is required (shows warning if not selected) */
    required?: boolean;
    /** Whether the selector is disabled (after test starts) */
    disabled?: boolean;
    /** Last used mode (for suggestion) */
    lastUsedMode?: AudioMode;
    /** Custom class name */
    className?: string;
}

export const AudioModeSelector: React.FC<AudioModeSelectorProps> = ({
    value,
    onChange,
    required = true,
    disabled = false,
    lastUsedMode,
    className,
}) => {
    const renderMode = (
        mode: AudioMode,
        title: string,
        description: string,
        features: string[],
        icon: React.ReactNode,
    ) => {
        const isSelected = value === mode;
        return (
            <button
                type="button"
                className={`tm-branch-node${isSelected ? ' is-selected' : ''}${disabled ? ' is-disabled' : ''}`}
                onClick={() => {
                    if (!disabled) onChange(mode);
                }}
                aria-pressed={isSelected}
                aria-disabled={disabled}
                disabled={disabled}
            >
                <span className="tm-branch-node__head">
                    <span
                        className="tm-branch-node__title"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                    >
                        {icon}
                        <span>{title}</span>
                    </span>
                    <span className="tm-pill tm-pill--sage">{isSelected ? 'Selected' : 'Choose'}</span>
                </span>
                <span className="tm-muted">{description}</span>
                <span className="tm-stack tm-stack--tight">
                    {features.map((feature) => (
                        <span className="tm-muted" key={feature}>
                            &bull; {feature}
                        </span>
                    ))}
                </span>
            </button>
        );
    };

    return (
        <div className={className}>
            <div className="tm-smart-rec">
                <div className="tm-smart-rec__main">
                    <div className="tm-smart-rec__head">
                        <span
                            className="tm-label"
                            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                        >
                            <IconHeadphones size={18} aria-hidden="true" />
                            <span>Classroom Audio Mode</span>
                        </span>
                        {required && !value && (
                            <span className="tm-pill tm-pill--warm">Required</span>
                        )}
                    </div>

                    <div className="tm-branch-grid tm-branch-grid--2">
                        {renderMode(
                            'online',
                            'Online Class (Remote)',
                            'Students join from different locations.',
                            [
                                'Each student hears audio on their device',
                                'Audio stays synced to your position',
                            ],
                            <IconRadio size={18} aria-hidden="true" />,
                        )}
                        {renderMode(
                            'offline',
                            'Offline Class (Classroom)',
                            'Students are together in one room.',
                            [
                                'Only your device plays audio',
                                'Students follow progress in the room',
                            ],
                            <IconSchool size={18} aria-hidden="true" />,
                        )}
                    </div>
                </div>

                {lastUsedMode && !value && (
                    <div className="tm-smart-rec__bar">
                        <span className="tm-pill tm-pill--sage">
                            <span className="tm-signal-bars" aria-hidden="true">
                                <span style={{ height: 5 }} />
                                <span style={{ height: 8 }} />
                                <span style={{ height: 11 }} />
                            </span>
                            Last time you used: {lastUsedMode === 'online' ? 'Online Class' : 'Offline Class'}
                        </span>
                    </div>
                )}
            </div>

            {required && !value && !disabled && (
                <div className="tm-callout tm-callout--warm" style={{ marginTop: 10 }}>
                    <IconAlertTriangle size={17} aria-hidden="true" style={{ flex: '0 0 auto', marginTop: 2 }} />
                    <span>You must select a mode to start the test</span>
                </div>
            )}

            {disabled && (
                <p className="tm-muted" style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8 }}>
                    <IconLock size={15} aria-hidden="true" />
                    <span>Mode is locked during test. End the test to change mode.</span>
                </p>
            )}
        </div>
    );
};

export default AudioModeSelector;
