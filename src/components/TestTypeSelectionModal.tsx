/**
 * TestTypeSelectionModal
 *
 * Modal for selecting test type and skill variation when creating a new test.
 * Flow: Test Type -> Skill Selection -> Navigate to appropriate test maker
 *
 * @usage
 * <TestTypeSelectionModal
 *   opened={showModal}
 *   onClose={() => setShowModal(false)}
 *   onConfirm={(type, skill) => navigateTo(...)}
 * />
 */

import React, { useState } from 'react';
import {
    IconArrowsShuffle,
    IconBook2,
    IconBriefcase,
    IconChevronLeft,
    IconChevronRight,
    IconHeadphones,
    IconMicrophone,
    IconPalette,
    IconPencil,
    IconSchool,
    IconWorld,
} from '@tabler/icons-react';
import { NativeDialog } from './assignment/NativeDialog';
import './teacher-ui/TeacherMaterialsModals.css';

// ═══════════════════════════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════════════════════════

type TestType = 'IELTS' | 'TOEIC' | 'SAT' | 'THCS-THPT' | 'Mixed-Test';
type Skill = 'Reading' | 'Listening' | 'Writing' | 'Speaking' | 'Mixed-Test';

interface TestTypeOption {
    id: TestType;
    label: string;
    description: string;
    icon: React.ReactNode;
    skills: Skill[];
    available: boolean;
}

interface TestTypeSelectionModalProps {
    opened: boolean;
    onClose: () => void;
    onConfirm: (testType: TestType, skill: Skill) => void;
}

// ═══════════════════════════════════════════════════════════════
// CONSTANTS
// ═══════════════════════════════════════════════════════════════

const TEST_TYPES: TestTypeOption[] = [
    {
        id: 'IELTS',
        label: 'IELTS',
        description: 'International English Language Testing System',
        icon: <IconWorld size={20} aria-hidden="true" />,
        skills: ['Reading', 'Listening', 'Writing', 'Speaking', 'Mixed-Test'],
        available: true,
    },
    {
        id: 'TOEIC',
        label: 'TOEIC',
        description: 'Test of English for International Communication',
        icon: <IconBriefcase size={20} aria-hidden="true" />,
        skills: ['Reading', 'Listening', 'Mixed-Test'],
        available: false,
    },
    {
        id: 'SAT',
        label: 'SAT',
        description: 'Scholastic Assessment Test',
        icon: <IconBook2 size={20} aria-hidden="true" />,
        skills: ['Reading', 'Writing', 'Mixed-Test'],
        available: false,
    },
    {
        id: 'THCS-THPT',
        label: 'THCS-THPT',
        description: 'Vietnamese National High School Exam',
        icon: <IconSchool size={20} aria-hidden="true" />,
        skills: ['Mixed-Test'],
        available: true,
    },
    {
        id: 'Mixed-Test',
        label: 'Custom Test',
        description: 'Create a custom test with any question types',
        icon: <IconPalette size={20} aria-hidden="true" />,
        skills: ['Mixed-Test'],
        available: false,
    },
];

const SKILL_ICONS: Record<Skill, React.ReactNode> = {
    Reading: <IconBook2 size={22} aria-hidden="true" />,
    Listening: <IconHeadphones size={22} aria-hidden="true" />,
    Writing: <IconPencil size={22} aria-hidden="true" />,
    Speaking: <IconMicrophone size={22} aria-hidden="true" />,
    'Mixed-Test': <IconArrowsShuffle size={22} aria-hidden="true" />,
};

// ═══════════════════════════════════════════════════════════════
// COMPONENT
// ═══════════════════════════════════════════════════════════════

const TestTypeSelectionModal: React.FC<TestTypeSelectionModalProps> = ({
    opened,
    onClose,
    onConfirm,
}) => {
    const [step, setStep] = useState<'type' | 'skill'>('type');
    const [selectedType, setSelectedType] = useState<TestType | null>(null);

    const handleClose = () => {
        setStep('type');
        setSelectedType(null);
        onClose();
    };

    const handleTypeSelect = (type: TestType) => {
        const typeConfig = TEST_TYPES.find((t) => t.id === type);
        if (typeConfig && typeConfig.skills.length === 1) {
            onConfirm(type, typeConfig.skills[0]!);
            handleClose();
            return;
        }
        setSelectedType(type);
        setStep('skill');
    };

    const handleSkillSelect = (skill: Skill) => {
        if (selectedType) {
            onConfirm(selectedType, skill);
            handleClose();
        }
    };

    const handleBack = () => {
        setStep('type');
        setSelectedType(null);
    };

    const currentTestType = TEST_TYPES.find((t) => t.id === selectedType);

    return (
        <NativeDialog
            opened={opened}
            onClose={handleClose}
            title={step === 'type' ? 'Create New Test' : `${selectedType} - Select Skill`}
            className="tm-modal tm-modal--md"
        >
            <div className="tm-stack">
                <p className="tm-muted">
                    {step === 'type'
                        ? 'Choose the type of test you want to create'
                        : 'Select which skill section to create'}
                </p>

                {step === 'type' ? (
                    <div className="tm-stack tm-stack--tight">
                        {TEST_TYPES.map((type) => (
                            <button
                                key={type.id}
                                type="button"
                                disabled={!type.available}
                                onClick={() => type.available && handleTypeSelect(type.id)}
                                className={`tm-branch-node ${!type.available ? 'is-disabled' : ''}`.trim()}
                                style={{
                                    cursor: type.available ? 'pointer' : 'not-allowed',
                                    width: '100%',
                                    flexDirection: 'row',
                                    alignItems: 'center',
                                    gap: 12,
                                }}
                            >
                                <span
                                    style={{
                                        width: 40,
                                        height: 40,
                                        borderRadius: 10,
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        flexShrink: 0,
                                        background: type.available
                                            ? 'var(--teacher-accent-soft, #e7f0e4)'
                                            : 'var(--teacher-subtle, #f3f1ea)',
                                        color: type.available
                                            ? 'var(--teacher-accent, #3f6a58)'
                                            : 'var(--teacher-muted, #63685e)',
                                    }}
                                >
                                    {type.icon}
                                </span>
                                <span style={{ flex: 1, minWidth: 0 }}>
                                    <span style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                        <span className="tm-branch-node__title">{type.label}</span>
                                        {!type.available && (
                                            <span className="tm-pill">COMING SOON</span>
                                        )}
                                    </span>
                                    <span className="tm-muted" style={{ display: 'block', marginTop: 2 }}>
                                        {type.description}
                                    </span>
                                </span>
                                {type.available && (
                                    <IconChevronRight
                                        size={18}
                                        aria-hidden="true"
                                        style={{ color: 'var(--teacher-accent, #3f6a58)', flexShrink: 0 }}
                                    />
                                )}
                            </button>
                        ))}
                    </div>
                ) : (
                    <div className="tm-stack tm-stack--tight">
                        <button
                            type="button"
                            className="tm-btn tm-btn--ghost tm-btn--sm"
                            onClick={handleBack}
                            style={{ alignSelf: 'flex-start', paddingLeft: 0 }}
                        >
                            <IconChevronLeft size={16} aria-hidden="true" />
                            Back to Test Types
                        </button>

                        <div
                            style={{
                                display: 'grid',
                                gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))',
                                gap: 10,
                            }}
                        >
                            {currentTestType?.skills.map((skill) => {
                                const isAvailable =
                                    skill === 'Reading' || skill === 'Listening' || skill === 'Writing';

                                return (
                                    <button
                                        key={skill}
                                        type="button"
                                        disabled={!isAvailable}
                                        onClick={() => isAvailable && handleSkillSelect(skill)}
                                        className={`tm-branch-node ${!isAvailable ? 'is-disabled' : ''}`.trim()}
                                        style={{
                                            cursor: isAvailable ? 'pointer' : 'not-allowed',
                                            alignItems: 'center',
                                            textAlign: 'center',
                                            padding: '16px 12px',
                                        }}
                                    >
                                        <span
                                            style={{
                                                width: 40,
                                                height: 40,
                                                borderRadius: 10,
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                background: isAvailable
                                                    ? 'var(--teacher-accent-soft, #e7f0e4)'
                                                    : 'var(--teacher-subtle, #f3f1ea)',
                                                color: isAvailable
                                                    ? 'var(--teacher-accent, #3f6a58)'
                                                    : 'var(--teacher-muted, #63685e)',
                                            }}
                                        >
                                            {SKILL_ICONS[skill]}
                                        </span>
                                        <span className="tm-branch-node__title">
                                            {skill === 'Mixed-Test' ? 'Mixed' : skill}
                                        </span>
                                        {!isAvailable && (
                                            <span className="tm-pill">Coming Soon</span>
                                        )}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                )}

                <div className="tm-footer tm-footer--inline">
                    <div className="tm-footer__actions">
                        <button type="button" className="tm-btn" onClick={handleClose}>
                            Cancel
                        </button>
                    </div>
                </div>
            </div>
        </NativeDialog>
    );
};

export default TestTypeSelectionModal;
