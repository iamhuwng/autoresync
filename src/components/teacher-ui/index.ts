export { TeacherWorkspaceShell, type TeacherWorkspaceShellProps } from './TeacherWorkspaceShell';
export {
    OperationalHubLayout,
    WorkspaceLedgerLayout,
    RecordDetailLayout,
    type OperationalHubLayoutProps,
    type WorkspaceLedgerLayoutProps,
    type RecordDetailLayoutProps,
} from './TeacherPageArchetypes';
export {
    TeacherContextualInspector,
    type TeacherContextualInspectorProps,
} from './TeacherContextualInspector';
export {
    TeacherStateBlock,
    type TeacherStateBlockProps,
    type TeacherStateVariant,
} from './TeacherStateBlock';
export {
    TeacherConfirmDialog,
    type TeacherConfirmDialogProps,
} from './TeacherConfirmDialog';
export {
    useTeacherShellHeader,
    useTeacherNavigationGuard,
    useTeacherShellContext,
    type TeacherBreadcrumbItem,
    type TeacherShellHeaderConfig,
    type TeacherNavigationGuard,
} from '../../context/TeacherShellContext';
export {
    createTeacherOriginState,
    readTeacherOriginState,
    buildOriginBackLabel,
    type TeacherOriginState,
    type TeacherRouteStateCarrier,
} from '../../utils/teacherOriginState';

// Battle-tested Materials primitives re-exported as part of the Teacher UI Kit
export { default as TeacherEditorialTabs, getMaterialsTabId, getMaterialsPanelId } from '../modern/ContentTabs';
export { default as TeacherFilterBar } from '../modern/SearchFilterBar';
export { default as TeacherEditorialLedger } from '../modern/MaterialListView';
export { default as TeacherSelectionDock } from '../modern/MaterialSelectionToolbar';
export { toast } from '../modern/ToastNotification';
