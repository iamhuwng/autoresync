import React from 'react';
import { TeacherStateBlock } from '../../components/teacher-ui';
import type { TestAssignment } from '../../types/class.types';

export interface ClassTestsTabProps {
    readonly assignments: readonly TestAssignment[];
    readonly readOnly?: boolean;
    readonly onAssignNewTest: () => void;
}

export const ClassTestsTab: React.FC<ClassTestsTabProps> = ({
    readOnly = false,
    onAssignNewTest,
}) => {
    return (
        <div className="tc-tab-stack" data-testid="class-tests-placeholder">
            <TeacherStateBlock
                variant="empty"
                title="Class Tests — Coming soon"
                detail="In-class test tracking is currently unavailable. Assign take-home work from Homework or manage study materials in Materials."
                actionLabel={readOnly ? undefined : 'Open Materials'}
                onAction={readOnly ? undefined : onAssignNewTest}
            />
        </div>
    );
};
