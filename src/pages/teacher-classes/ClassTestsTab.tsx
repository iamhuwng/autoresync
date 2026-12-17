import React from 'react';
import { TeacherStateBlock } from '../../components/teacher-ui';
import type { TestAssignment } from '../../types/class.types';

export interface ClassTestsTabProps {
    readonly assignments: readonly TestAssignment[];
    readonly readOnly?: boolean;
    readonly onAssignNewTest: () => void;
    readonly onViewResults: () => void;
}

export const ClassTestsTab: React.FC<ClassTestsTabProps> = ({
    readOnly = false,
    onAssignNewTest,
}) => {
    return (
        <div className="tc-tab-stack" data-testid="class-tests-placeholder">
            <TeacherStateBlock
                variant="empty"
                title="Class Tests — Under construction"
                detail="We're redesigning this space for live in-class test runs and class scoreboards. Use Homework for take-home assignments or launch live sessions from Materials."
                actionLabel={readOnly ? undefined : 'Open Materials'}
                onAction={readOnly ? undefined : onAssignNewTest}
            />
        </div>
    );
};
