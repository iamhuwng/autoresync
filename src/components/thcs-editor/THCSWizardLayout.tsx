/**
 * THCSWizardLayout — Soft Iris Split Desk shell for THCS Studio.
 * Preserves TeacherHeader flush to the top viewport edge in page mode, and blends
 * cleanly into TestCreationModal without duplicate chrome in embedded mode.
 */
import React, { useEffect, useRef } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { TeacherHeader } from '../navigation';
import THCSWizardStepper, { WIZARD_STEPS, type WizardStep } from './THCSWizardStepper';
import './THCSStudio.css';

export interface THCSWizardLayoutProps {
    currentStep: number;
    contentKey?: string | number;
    isEditMode: boolean;
    onStepChange: (step: number) => void;
    saveStatusText?: string;
    saveStatusTone?: 'ok' | 'warn' | 'danger' | 'muted';
    stepCompletion?: boolean[];
    missingKeysCount?: number;
    totalQuestions?: number;
    onJumpToQuestionNumber?: (questionNumber: number) => void;
    children: React.ReactNode;
    footer?: React.ReactNode;
    presentation?: 'page' | 'embedded';
    steps?: WizardStep[];
}

const THCSWizardLayout: React.FC<THCSWizardLayoutProps> = ({
    currentStep,
    contentKey,
    isEditMode,
    onStepChange,
    saveStatusText,
    saveStatusTone,
    stepCompletion,
    missingKeysCount,
    totalQuestions,
    onJumpToQuestionNumber,
    children,
    footer,
    presentation = 'page',
    steps = WIZARD_STEPS,
}) => {
    const { user, profile, logout } = useAuth();
    const contentRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (contentRef.current) {
            contentRef.current.scrollTop = 0;
        }
    }, [currentStep, contentKey]);

    if (presentation === 'embedded') {
        return (
            <div className="thcs-sd thcs-studio-embedded">
                <div ref={contentRef} className="thcs-studio-scroll">
                    <div className="thcs-studio-content">{children}</div>
                </div>
                {footer && <div className="thcs-footer">{footer}</div>}
            </div>
        );
    }

    return (
        <div className="thcs-sd thcs-studio-page">
            <TeacherHeader
                pageTitle="THCS-THPT Studio"
                userId={user?.uid}
                userRole={profile?.role}
                userDisplayName={profile?.displayName || user?.displayName || user?.email}
                userEmail={profile?.email || user?.email}
                userAvatarUrl={profile?.avatarUrl || profile?.photoURL || user?.photoURL}
                onLogout={logout}
            />

            <main className="thcs-studio-main">
                <THCSWizardStepper
                    steps={steps}
                    currentStep={currentStep}
                    freeNavigation={isEditMode}
                    onStepClick={onStepChange}
                    stepCompletion={stepCompletion}
                    missingKeysCount={missingKeysCount}
                    totalQuestions={totalQuestions}
                    onJumpToQuestionNumber={onJumpToQuestionNumber}
                    saveStatusText={saveStatusText}
                    saveStatusTone={saveStatusTone}
                    presentation="page"
                />

                <div ref={contentRef} className="thcs-studio-content">
                    {children}
                </div>

                {footer && <footer className="thcs-footer">{footer}</footer>}
            </main>
        </div>
    );
};

export default THCSWizardLayout;
