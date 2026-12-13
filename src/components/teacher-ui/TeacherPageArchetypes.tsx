import React from 'react';
import { IconArrowLeft } from '@tabler/icons-react';
import { TeacherWorkspaceShell, type TeacherWorkspaceShellProps } from './TeacherWorkspaceShell';
import './TeacherPageArchetypes.css';

type ShellPassThrough = Omit<TeacherWorkspaceShellProps, 'children'>;

export interface OperationalHubLayoutProps extends ShellPassThrough {
    readonly viewSwitch?: React.ReactNode;
    readonly mainId?: string;
    readonly mainClassName?: string;
    readonly children: React.ReactNode;
}

/**
 * Archetype 1 — Operational Hub (Teacher Home).
 * Viewport-budgeted multi-region workspace with optional compact view switch.
 */
export const OperationalHubLayout: React.FC<OperationalHubLayoutProps> = ({
    viewSwitch,
    mainId = 'teacher-workspace-main',
    mainClassName,
    children,
    ...shellProps
}) => {
    const mainClasses = ['teacher-archetype-hub-main', mainClassName].filter(Boolean).join(' ');
    return (
        <TeacherWorkspaceShell {...shellProps} skipHref={shellProps.skipHref ?? `#${mainId}`}>
            {viewSwitch}
            <main className={mainClasses} id={mainId} tabIndex={-1}>
                {children}
            </main>
        </TeacherWorkspaceShell>
    );
};

export interface WorkspaceLedgerLayoutProps extends ShellPassThrough {
    readonly topContext?: React.ReactNode;
    readonly tabs?: React.ReactNode;
    readonly toolbar?: React.ReactNode;
    readonly selectionDock?: React.ReactNode;
    readonly inspector?: React.ReactNode;
    readonly inspectorOpen?: boolean;
    readonly mainId?: string;
    readonly mainClassName?: string;
    readonly children: React.ReactNode;
}

/**
 * Archetype 2 — Workspace Ledger / Directory (Materials, Students, Homework List, Classes, Courses, Grading).
 * Provides standard matte editorial sheet, optional top context, tabs, pinned toolbar,
 * zero-space floating selection dock, and responsive right-side contextual inspector.
 */
export const WorkspaceLedgerLayout: React.FC<WorkspaceLedgerLayoutProps> = ({
    topContext,
    tabs,
    toolbar,
    selectionDock,
    inspector,
    inspectorOpen = false,
    mainId = 'teacher-workspace-main',
    mainClassName,
    children,
    ...shellProps
}) => {
    const mainClasses = ['teacher-archetype-ledger-main', mainClassName].filter(Boolean).join(' ');
    const usesStructuredSheet = Boolean(tabs || toolbar);

    return (
        <TeacherWorkspaceShell {...shellProps} skipHref={shellProps.skipHref ?? `#${mainId}`}>
            <main
                className={mainClasses}
                id={mainId}
                tabIndex={-1}
                data-inspector-open={inspectorOpen ? 'true' : 'false'}
            >
                {topContext && <div className="teacher-archetype-ledger-top">{topContext}</div>}
                <div className="teacher-archetype-ledger-stage" data-inspector-open={inspectorOpen ? 'true' : 'false'}>
                    <div className="teacher-archetype-ledger-primary">
                        {usesStructuredSheet ? (
                            <section className="teacher-archetype-sheet-wrap">
                                {tabs && <div className="teacher-archetype-sheet-tabs">{tabs}</div>}
                                <div className="teacher-archetype-sheet">
                                    {toolbar && <div className="teacher-archetype-sheet-toolbar">{toolbar}</div>}
                                    <div className="teacher-archetype-sheet-body">{children}</div>
                                </div>
                            </section>
                        ) : (
                            children
                        )}
                        {selectionDock}
                    </div>
                    {inspectorOpen && inspector}
                </div>
            </main>
        </TeacherWorkspaceShell>
    );
};

export interface RecordDetailLayoutProps extends ShellPassThrough {
    readonly backLabel?: string;
    readonly onBack?: () => void;
    readonly masthead?: React.ReactNode;
    readonly actions?: React.ReactNode;
    readonly tabs?: React.ReactNode;
    readonly inspector?: React.ReactNode;
    readonly inspectorOpen?: boolean;
    readonly mainId?: string;
    readonly mainClassName?: string;
    readonly children: React.ReactNode;
}

/**
 * Archetype 3 — Record Detail & Settings (Homework Detail, Class Detail, Course Profile,
 * Student History, Material Profile, Teacher Profile & Settings, Result Detail).
 */
export const RecordDetailLayout: React.FC<RecordDetailLayoutProps> = ({
    backLabel,
    onBack,
    masthead,
    actions,
    tabs,
    inspector,
    inspectorOpen = false,
    mainId = 'teacher-workspace-main',
    mainClassName,
    children,
    ...shellProps
}) => {
    const mainClasses = ['teacher-archetype-detail-main', mainClassName].filter(Boolean).join(' ');

    return (
        <TeacherWorkspaceShell {...shellProps} skipHref={shellProps.skipHref ?? `#${mainId}`}>
            <main
                className={mainClasses}
                id={mainId}
                tabIndex={-1}
                data-inspector-open={inspectorOpen ? 'true' : 'false'}
            >
                {onBack && backLabel && (
                    <div className="teacher-archetype-detail-return">
                        <button type="button" className="teacher-archetype-back-btn" onClick={onBack}>
                            <IconArrowLeft size={15} stroke={1.9} aria-hidden="true" />
                            <span>{backLabel}</span>
                        </button>
                    </div>
                )}
                {(masthead || actions) && (
                    <section className="teacher-archetype-detail-masthead">
                        <div className="teacher-archetype-detail-meta">{masthead}</div>
                        {actions && <div className="teacher-archetype-detail-actions">{actions}</div>}
                    </section>
                )}
                {tabs && <div className="teacher-archetype-detail-tabs">{tabs}</div>}
                <div className="teacher-archetype-detail-stage" data-inspector-open={inspectorOpen ? 'true' : 'false'}>
                    <section className="teacher-archetype-detail-body">{children}</section>
                    {inspectorOpen && inspector}
                </div>
            </main>
        </TeacherWorkspaceShell>
    );
};

export interface FocusedStudioLayoutProps extends ShellPassThrough {
    readonly toolbar?: React.ReactNode;
    readonly statusBar?: React.ReactNode;
    readonly inspector?: React.ReactNode;
    readonly inspectorOpen?: boolean;
    readonly mainId?: string;
    readonly mainClassName?: string;
    readonly children: React.ReactNode;
}

/**
 * Archetype 4 — Focused Studio & Authoring (Reading V2 Studio, Listening V2 Studio,
 * THCS Test Editor, Writing Grading).
 * Full-width workspace canvas inside the persistent Teacher Workspace Shell with
 * optional sticky action toolbar, status bar, unsaved-work navigationGuard, and inspector.
 */
export const FocusedStudioLayout: React.FC<FocusedStudioLayoutProps> = ({
    toolbar,
    statusBar,
    inspector,
    inspectorOpen = false,
    mainId = 'teacher-workspace-main',
    mainClassName,
    children,
    ...shellProps
}) => {
    const mainClasses = ['teacher-archetype-studio-main', mainClassName].filter(Boolean).join(' ');

    return (
        <TeacherWorkspaceShell {...shellProps} skipHref={shellProps.skipHref ?? `#${mainId}`}>
            <main
                className={mainClasses}
                id={mainId}
                tabIndex={-1}
                data-inspector-open={inspectorOpen ? 'true' : 'false'}
            >
                {toolbar && <div className="teacher-archetype-studio-toolbar">{toolbar}</div>}
                <div className="teacher-archetype-studio-stage" data-inspector-open={inspectorOpen ? 'true' : 'false'}>
                    <section className="teacher-archetype-studio-canvas">{children}</section>
                    {inspectorOpen && inspector}
                </div>
                {statusBar && <footer className="teacher-archetype-studio-status">{statusBar}</footer>}
            </main>
        </TeacherWorkspaceShell>
    );
};
