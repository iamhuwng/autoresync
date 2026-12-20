/**
 * Audio Configuration Types for Listening Tests
 */

export type AudioLoadingStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface AudioSectionLoadState {
    section: number;
    status: AudioLoadingStatus;
    bufferedDuration?: number;
    errorMessage?: string;
}

export type AudioPlayerMode = 'solo';

export interface AudioControlsConfig {
    showPlayPause: boolean;
    showProgressBar: boolean;
    showSeekControl: boolean;
    showSpeedControl: boolean;
    showSkipSection: boolean;
    showVolumeControl: boolean;
}

export const AUDIO_CONTROLS_PRESETS = {
    /** IELTS Standard: No controls except volume - simulates real exam conditions */
    IELTS_STANDARD: {
        showPlayPause: false,
        showProgressBar: true,
        showSeekControl: false,
        showSpeedControl: false,
        showSkipSection: false,
        showVolumeControl: true,
    } as AudioControlsConfig,

    /** Practice Mode: Full controls for self-study */
    PRACTICE_MODE: {
        showPlayPause: true,
        showProgressBar: true,
        showSeekControl: true,
        showSpeedControl: true,
        showSkipSection: true,
        showVolumeControl: true,
    } as AudioControlsConfig,

    /** Relaxed Mode: Play/pause and volume only - moderate exam simulation */
    RELAXED_MODE: {
        showPlayPause: true,
        showProgressBar: true,
        showSeekControl: false,
        showSpeedControl: false,
        showSkipSection: false,
        showVolumeControl: true,
    } as AudioControlsConfig,
} as const;
