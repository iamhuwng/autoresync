/**
 * Admin Migration Page
 * Run database migrations for ownership fields
 */

import React, { useId, useState } from 'react';
import {
    IconAlertTriangle,
    IconArrowLeft,
    IconBook,
    IconCheck,
    IconDatabase,
    IconInfoCircle,
    IconPlayerPlay,
    IconSearch,
} from '@tabler/icons-react';
import {
    runOwnershipMigration,
    dryRunOwnershipMigration,
} from '../services/migrations/addOwnershipFields';
import { useAuth } from '../hooks/useAuth';
import { useNavigation } from '../hooks/useNavigation';
import { toast } from '../components/modern/ToastNotification';
import { TeacherConfirmDialog } from '../components/teacher-ui/TeacherConfirmDialog';
import '../components/admin/admin-warm-matte.css';

interface MigrationResult {
    success: boolean;
    testsUpdated: number;
    classesUpdated: number;
    errors: string[];
}

const AdminMigrationPage: React.FC = () => {
    const { navigateTo } = useNavigation('admin');
    const { user } = useAuth();
    const uidInputId = useId();
    const [isRunning, setIsRunning] = useState(false);
    const [confirmOpen, setConfirmOpen] = useState(false);
    const [dryRunResults, setDryRunResults] = useState<{
        testsToMigrate: number;
        classesToMigrate: number;
    } | null>(null);
    const [migrationResults, setMigrationResults] = useState<MigrationResult | null>(null);
    const [superAdminUid, setSuperAdminUid] = useState('');

    const handleDryRun = async () => {
        setIsRunning(true);
        try {
            const results = await dryRunOwnershipMigration();
            setDryRunResults(results);
            toast.info(
                `Dry run complete: ${results.testsToMigrate} test(s) and ${results.classesToMigrate} class(es) need migration.`
            );
        } catch (error) {
            console.error('Dry run failed:', error);
            setDryRunResults(null);
            toast.error('Dry run failed. Check console for details.');
        } finally {
            setIsRunning(false);
        }
    };

    const handleRunMigrationClick = () => {
        if (!superAdminUid.trim()) {
            toast.warning('Please enter the Super Admin UID.');
            return;
        }
        setConfirmOpen(true);
    };

    const executeMigration = async () => {
        const targetUid = superAdminUid.trim();
        if (!targetUid) {
            setConfirmOpen(false);
            toast.warning('Please enter the Super Admin UID.');
            return;
        }

        setIsRunning(true);
        try {
            const results = await runOwnershipMigration(targetUid);
            setMigrationResults(results);
            setConfirmOpen(false);
            if (results.success) {
                toast.success('Migration completed successfully.');
            } else {
                toast.warning('Migration completed with errors. Check results below.');
            }
        } catch (error) {
            console.error('Migration failed:', error);
            setConfirmOpen(false);
            toast.error('Migration failed. Check console for details.');
        } finally {
            setIsRunning(false);
        }
    };

    return (
        <div className="admin-wm-root admin-wm-page" style={{ minHeight: '100vh' }}>
            <header
                style={{
                    background: 'var(--admin-surface)',
                    borderBottom: '1px solid var(--admin-border)',
                    position: 'sticky',
                    top: 0,
                    zIndex: 20,
                }}
            >
                <div
                    className="admin-wm-group admin-wm-group--between"
                    style={{ maxWidth: '940px', margin: '0 auto', padding: '14px 20px' }}
                >
                    <div className="admin-wm-group">
                        <IconDatabase
                            size={20}
                            style={{ color: 'var(--admin-accent)' }}
                            aria-hidden="true"
                        />
                        <h1 className="admin-wm-heading" style={{ fontSize: '1.375rem' }}>
                            Database Migration
                        </h1>
                    </div>
                    <button
                        type="button"
                        className="admin-wm-btn"
                        onClick={() =>
                            navigateTo('LOBBY', {}, { reason: 'admin_migration_back_to_lobby' })
                        }
                    >
                        <IconArrowLeft size={16} aria-hidden="true" />
                        <span>Back to Lobby</span>
                    </button>
                </div>
            </header>

            <main style={{ maxWidth: '940px', margin: '0 auto', padding: '24px 20px 40px' }}>
                <div className="admin-wm-stack admin-wm-stack--lg">
                    <div className="admin-wm-alert admin-wm-alert--info" role="note">
                        <div className="admin-wm-group admin-wm-group--nowrap" style={{ alignItems: 'flex-start' }}>
                            <IconInfoCircle size={18} style={{ flexShrink: 0, marginTop: '2px' }} aria-hidden="true" />
                            <div>
                                <div className="admin-wm-alert-title">Migration Purpose</div>
                                <div>
                                    This migration adds <code>ownerId</code> and <code>isPublic</code> fields to
                                    existing tests. Legacy tests will be assigned to a super admin account and
                                    marked as public so all teachers can access them.
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Step 1: Super Admin UID Input */}
                    <section className="admin-wm-sheet admin-wm-stack">
                        <h2 className="admin-wm-section-title">Step 1: Enter Super Admin UID</h2>
                        <div className="admin-wm-muted">
                            Current user UID:{' '}
                            <code
                                style={{
                                    background: 'var(--admin-subtle)',
                                    padding: '2px 6px',
                                    borderRadius: '6px',
                                    border: '1px solid var(--admin-border)',
                                }}
                            >
                                {user?.uid || 'Not logged in'}
                            </code>
                        </div>

                        <div className="admin-wm-field">
                            <label htmlFor={uidInputId} className="admin-wm-label">
                                Super Admin UID
                            </label>
                            <input
                                id={uidInputId}
                                type="text"
                                className="admin-wm-input"
                                style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
                                value={superAdminUid}
                                onChange={(e) => setSuperAdminUid(e.currentTarget.value)}
                                placeholder="Enter super admin UID (or use current user UID)"
                                disabled={isRunning}
                            />
                        </div>

                        <div>
                            <button
                                type="button"
                                className="admin-wm-btn admin-wm-btn--soft admin-wm-btn--sm"
                                onClick={() => setSuperAdminUid(user?.uid || '')}
                                disabled={isRunning || !user?.uid}
                            >
                                Use Current User UID
                            </button>
                        </div>
                    </section>

                    {/* Step 2: Dry Run */}
                    <section className="admin-wm-sheet admin-wm-stack">
                        <h2 className="admin-wm-section-title">
                            Step 2: Check What Will Be Migrated (Dry Run)
                        </h2>
                        <div>
                            <button
                                type="button"
                                className="admin-wm-btn admin-wm-btn--primary"
                                onClick={() => void handleDryRun()}
                                disabled={isRunning}
                            >
                                <IconSearch size={16} aria-hidden="true" />
                                <span>{isRunning ? 'Running...' : 'Run Dry Run'}</span>
                            </button>
                        </div>

                        {dryRunResults && (
                            <div className="admin-wm-alert" role="status">
                                <div>
                                    <div className="admin-wm-alert-title">Dry Run Results</div>
                                    <ul style={{ margin: '6px 0 0', paddingLeft: '1.25rem' }}>
                                        <li>
                                            Tests needing migration:{' '}
                                            <strong>{dryRunResults.testsToMigrate}</strong>
                                        </li>
                                        <li>
                                            Classes needing migration:{' '}
                                            <strong>{dryRunResults.classesToMigrate}</strong>
                                        </li>
                                    </ul>
                                </div>
                            </div>
                        )}
                    </section>

                    {/* Step 3: Run Migration */}
                    <section className="admin-wm-sheet admin-wm-stack">
                        <h2 className="admin-wm-section-title">Step 3: Run Migration</h2>

                        <div className="admin-wm-alert admin-wm-alert--warning" role="note">
                            <div className="admin-wm-group admin-wm-group--nowrap" style={{ alignItems: 'flex-start' }}>
                                <IconAlertTriangle
                                    size={18}
                                    style={{ flexShrink: 0, marginTop: '2px' }}
                                    aria-hidden="true"
                                />
                                <div>
                                    <div className="admin-wm-alert-title">Warning</div>
                                    <div>
                                        This will modify your Firebase database. Make sure you have a backup before
                                        continuing.
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div>
                            <button
                                type="button"
                                className="admin-wm-btn admin-wm-btn--primary"
                                onClick={handleRunMigrationClick}
                                disabled={isRunning || !superAdminUid.trim()}
                            >
                                <IconPlayerPlay size={16} aria-hidden="true" />
                                <span>{isRunning ? 'Running Migration...' : 'Run Migration'}</span>
                            </button>
                        </div>

                        {migrationResults && (
                            <div
                                className={`admin-wm-alert ${
                                    migrationResults.success
                                        ? 'admin-wm-alert--success'
                                        : 'admin-wm-alert--error'
                                }`}
                                role="status"
                            >
                                <div style={{ width: '100%' }}>
                                    <div
                                        className="admin-wm-alert-title admin-wm-group"
                                        style={{ gap: '6px' }}
                                    >
                                        {migrationResults.success ? (
                                            <IconCheck size={16} aria-hidden="true" />
                                        ) : (
                                            <IconAlertTriangle size={16} aria-hidden="true" />
                                        )}
                                        <span>
                                            {migrationResults.success
                                                ? 'Migration Successful'
                                                : 'Migration Completed with Errors'}
                                        </span>
                                    </div>
                                    <ul style={{ margin: '6px 0 0', paddingLeft: '1.25rem' }}>
                                        <li>
                                            Tests updated: <strong>{migrationResults.testsUpdated}</strong>
                                        </li>
                                        <li>
                                            Classes updated:{' '}
                                            <strong>{migrationResults.classesUpdated}</strong>
                                        </li>
                                        <li>
                                            Errors: <strong>{migrationResults.errors.length}</strong>
                                        </li>
                                    </ul>

                                    {migrationResults.errors.length > 0 && (
                                        <div style={{ marginTop: '10px' }}>
                                            <div className="admin-wm-label">Error Details</div>
                                            <ul
                                                style={{
                                                    margin: '4px 0 0',
                                                    paddingLeft: '1.25rem',
                                                    fontSize: '0.8125rem',
                                                }}
                                            >
                                                {migrationResults.errors.map((err, index) => (
                                                    <li key={index}>{err}</li>
                                                ))}
                                            </ul>
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}
                    </section>

                    {/* Instructions */}
                    <section className="admin-wm-sheet admin-wm-stack">
                        <div className="admin-wm-group" style={{ gap: '8px' }}>
                            <IconBook
                                size={18}
                                style={{ color: 'var(--admin-accent)' }}
                                aria-hidden="true"
                            />
                            <h2 className="admin-wm-section-title">What This Does</h2>
                        </div>
                        <ol
                            className="admin-wm-muted"
                            style={{ margin: 0, paddingLeft: '1.25rem', lineHeight: 1.75 }}
                        >
                            <li>Scans all tests in Firebase</li>
                            <li>
                                For items missing <code>ownerId</code>: sets it to the super admin UID you provide
                            </li>
                            <li>
                                For items missing <code>isPublic</code>: sets it to <code>true</code> (public)
                            </li>
                            <li>Preserves existing ownership data if already set</li>
                            <li>
                                Updates <code>updatedAt</code> timestamp
                            </li>
                        </ol>
                        <p className="admin-wm-muted" style={{ margin: 0 }}>
                            After migration, all legacy content will appear in the &ldquo;Public Library&rdquo; tab
                            for all teachers.
                        </p>
                    </section>
                </div>
            </main>

            <TeacherConfirmDialog
                open={confirmOpen}
                title="Run Ownership Migration"
                message={`This will migrate all legacy tests to be owned by ${superAdminUid.trim()} and marked as public. Continue?`}
                confirmLabel="Run Migration"
                cancelLabel="Cancel"
                tone="danger"
                busy={isRunning}
                onConfirm={executeMigration}
                onCancel={() => {
                    if (!isRunning) setConfirmOpen(false);
                }}
            />
        </div>
    );
};

export default AdminMigrationPage;
