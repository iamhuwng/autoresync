import { useId, useRef, useState } from 'react';
import {
  externalNotificationClient,
  isConnectionExpired,
  type ClientStudentTeacherLink,
  type GroupConnection,
  type StudentPrivateConnection,
} from '@/services/externalNotifications';
import { toast } from '@/components/modern/ToastNotification';
import { FEATURE_IDS } from '@/config/featureRegistry';
import { useFeatureTracking } from '@/hooks/useFeatureTracking';
import {
  formatDeliveryTimestamp,
  getConnectionStatusLabel,
} from './externalNotificationUiHelpers';
import './ExternalNotificationPanel.css';

export interface ExternalConnectionManagePanelProps {
  readonly mode: 'teacher' | 'super_admin';
}

type EntityKind = 'class' | 'saved_group' | 'student';
type ConnectionRecord = GroupConnection | StudentPrivateConnection;
type InspectedTarget = { readonly entityKind: EntityKind; readonly entityId: string };

type LookupState =
  | { readonly status: 'idle' }
  | { readonly status: 'loading' }
  | ({ readonly status: 'empty' } & InspectedTarget)
  | { readonly status: 'error'; readonly message: string }
  | { readonly status: 'student_links'; readonly entityKind: 'student'; readonly entityId: string; readonly links: readonly ClientStudentTeacherLink[] }
  | ({ readonly status: 'ok'; readonly connection: ConnectionRecord } & InspectedTarget);

function ConnectionDetailsCard({
  entityKind,
  entityId,
  connection,
  revoking,
  onRevoke,
}: {
  readonly entityKind: EntityKind;
  readonly entityId: string;
  readonly connection: ConnectionRecord | ClientStudentTeacherLink;
  readonly revoking: boolean;
  readonly onRevoke: () => Promise<void>;
}) {
  const titleId = useId();
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const status = isConnectionExpired(connection, Date.now()) ? 'expired' : connection.status;
  const canRevoke = status !== 'revoked' && status !== 'unlinked' &&
    (entityKind !== 'student' || Boolean(connection.teacherBotConnectionId));
  const groupConn = entityKind !== 'student' ? (connection as GroupConnection) : null;
  const studentConn = entityKind === 'student' ? (connection as StudentPrivateConnection) : null;
  const studentLink = 'classNames' in connection ? connection : null;

  return (
    <div
      className="ext-notif-preview__box"
      data-testid="managed-connection-details"
      role={studentLink ? 'group' : undefined}
      aria-labelledby={studentLink ? titleId : undefined}
    >
      <div className="ext-notif-panel__header">
        <strong id={studentLink ? titleId : undefined}>
          {studentLink ? (
            <>
              {studentLink.teacherDisplayName || studentLink.teacherId}
              {studentLink.botDisplayName ? ` · ${studentLink.botDisplayName}` : ''}
            </>
          ) : (
            <>
              {entityKind === 'class' ? 'Class' : entityKind === 'saved_group' ? 'Saved group' : 'Student'}:{' '}
              {entityId}
            </>
          )}
        </strong>
        <span className={`ext-notif-pill ext-notif-pill--${status}`}>
          {getConnectionStatusLabel(status)}
        </span>
      </div>

      {groupConn?.displayName ? (
        <p className="ext-notif-muted">
          <strong>Group label:</strong> {groupConn.displayName}
        </p>
      ) : null}

      {studentLink?.classNames.length ? (
        <p className="ext-notif-muted">Classes: {studentLink.classNames.join(', ')}</p>
      ) : null}

      <p className="ext-notif-muted">
        <strong>Bot connection:</strong> {connection.teacherBotConnectionId ? 'Linked to teacher Zalo Bot' : 'Not linked'}
        {connection.destinationRevision !== undefined ? ` • Revision #${connection.destinationRevision}` : ''}
      </p>

      {studentConn?.confirmedByStudentAt ? (
        <p className="ext-notif-muted">
          Confirmed by student: {formatDeliveryTimestamp(studentConn.confirmedByStudentAt)}
        </p>
      ) : groupConn?.verifiedAt ? (
        <p className="ext-notif-muted">
          Verified: {formatDeliveryTimestamp(groupConn.verifiedAt)}
        </p>
      ) : null}

      {studentLink?.updatedAt !== undefined ? (
        <p className="ext-notif-muted">Updated: {formatDeliveryTimestamp(studentLink.updatedAt)}</p>
      ) : null}

      {canRevoke ? (
        confirmRevoke ? (
          <div className="ext-notif-notice ext-notif-notice--warning" role="group" aria-label="Confirm revoke connection">
            <p className="ext-notif-muted" style={{ marginBottom: '0.5rem' }}>
              Revoke this Zalo connection? External notifications to this destination will stop immediately.
            </p>
            <div className="ext-notif-repair__actions">
              <button
                type="button"
                className="ext-notif-btn ext-notif-btn--ghost"
                disabled={revoking}
                onClick={() => setConfirmRevoke(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="ext-notif-btn ext-notif-btn--primary"
                disabled={revoking}
                onClick={async () => {
                  await onRevoke();
                  setConfirmRevoke(false);
                }}
              >
                {revoking ? 'Revoking...' : 'Confirm revoke'}
              </button>
            </div>
          </div>
        ) : (
          <div className="ext-notif-repair__actions">
            <button
              type="button"
              className="ext-notif-btn ext-notif-btn--secondary"
              disabled={revoking}
              onClick={() => setConfirmRevoke(true)}
            >
              Revoke connection
            </button>
          </div>
        )
      ) : null}
    </div>
  );
}

function useManagedConnection(mode: ExternalConnectionManagePanelProps['mode']) {
  const featureId = mode === 'super_admin' ? FEATURE_IDS.adminPanel : FEATURE_IDS.profile;
  const { trackAction } = useFeatureTracking(featureId, { trackPageView: false });
  const [entityKind, setEntityKind] = useState<EntityKind>('class');
  const [entityId, setEntityId] = useState('');
  const [lookup, setLookup] = useState<LookupState>({ status: 'idle' });
  const [revoking, setRevoking] = useState(false);
  const reqIdRef = useRef(0);
  const revokeInFlight = useRef(false);

  const changeEntityKind = (kind: EntityKind) => {
    reqIdRef.current += 1;
    setEntityKind(kind);
    setLookup({ status: 'idle' });
  };

  const handleLookup = async (event: React.FormEvent) => {
    event.preventDefault();
    if (revokeInFlight.current) return;
    const reqId = ++reqIdRef.current;
    const trimmedId = entityId.trim();
    if (!trimmedId) {
      setLookup({ status: 'error', message: 'Enter an ID to inspect its Zalo connection.' });
      return;
    }

    const target: InspectedTarget = { entityKind, entityId: trimmedId };
    setLookup({ status: 'loading' });
    trackAction('externalNotificationInspectConnection', { mode, entityKind });
    try {
      if (entityKind === 'student') {
        const result = await externalNotificationClient.listStudentTeacherLinks(trimmedId).catch(() => null);
        if (reqId !== reqIdRef.current) return;
        if (result?.status === 'ok' && result.data.length > 0) {
          setLookup({ status: 'student_links', entityKind, entityId: trimmedId, links: result.data });
          return;
        }
      }
      const res = await externalNotificationClient.getConnectionResult(entityKind, trimmedId);
      if (reqId !== reqIdRef.current) return;
      if (res.status === 'ok') {
        setLookup({ status: 'ok', ...target, connection: res.data });
      } else if (res.status === 'empty') {
        setLookup({ status: 'empty', ...target });
      } else {
        setLookup({ status: 'error', message: res.error });
      }
    } catch (err) {
      if (reqId !== reqIdRef.current) return;
      setLookup({
        status: 'error',
        message:
          err instanceof Error && err.message
            ? err.message
            : 'Could not inspect this Zalo connection.',
      });
    }
  };

  const handleRevoke = async (selectedBotId?: string) => {
    if ((lookup.status !== 'ok' && lookup.status !== 'student_links') || revokeInFlight.current) return;
    const { entityKind, entityId } = lookup;
    const botId = lookup.status === 'ok' ? lookup.connection.teacherBotConnectionId : selectedBotId;
    if (entityKind === 'student' && !botId) return;
    const reqId = reqIdRef.current;

    revokeInFlight.current = true;
    setRevoking(true);
    trackAction('externalNotificationRevokeConnection', { mode, entityKind });
    try {
      const payload =
        entityKind === 'student'
          ? {
              targetKind: 'student' as const,
              studentId: entityId,
              teacherBotConnectionId: botId,
              status: 'revoked' as const,
            }
          : {
              targetKind: entityKind,
              entityId,
              ...(botId ? { teacherBotConnectionId: botId } : {}),
              status: 'revoked' as const,
            };
      const res = await externalNotificationClient.disconnectConnection(payload);
      if (!res.ok) {
        toast.error(res.error || 'Could not revoke this Zalo connection.');
        return;
      }
      if (reqId === reqIdRef.current) {
        const { connection } = res;
        if (lookup.status === 'student_links') {
          const updatedAt = 'updatedAt' in connection && typeof connection.updatedAt === 'number'
            ? connection.updatedAt : undefined;
          setLookup({
            ...lookup,
            links: lookup.links.map((link) => link.teacherBotConnectionId === botId ? {
              ...link,
              status: connection.status,
              destinationRevision: connection.destinationRevision,
              confirmedByStudentAt: undefined,
              updatedAt,
            } : link),
          });
        } else {
          setLookup({ ...lookup, connection });
        }
      }
      if (res.teacherNoticeStatus === 'failed') {
        toast.warning('Revoked Zalo group connection. The action was audited, but the owning teacher could not be notified.');
      } else {
        toast.success(res.teacherNoticeStatus === 'recorded'
          ? 'Revoked Zalo group connection. Action audited and owning teacher notified.'
          : 'Revoked Zalo connection.');
      }
    } catch (err) {
      toast.error(
        err instanceof Error && err.message
          ? err.message
          : 'Could not revoke this Zalo connection.',
      );
    } finally {
      revokeInFlight.current = false;
      setRevoking(false);
    }
  };

  return { entityKind, entityId, changeEntityKind, setEntityId, lookup, revoking, handleLookup, handleRevoke };
}

function ExternalConnectionManagePanelInner({ mode }: ExternalConnectionManagePanelProps) {
  const kindSelectId = useId();
  const entityInputId = useId();
  const { entityKind, entityId, changeEntityKind, setEntityId, lookup, revoking, handleLookup, handleRevoke } = useManagedConnection(mode);

  return (
    <section
      className="ext-notif-panel"
      aria-label="External notification connection management"
      data-testid="external-connection-manage-panel"
    >
      <div className="ext-notif-panel__header">
        <h3 className="ext-notif-panel__title">
          {mode === 'super_admin'
            ? 'External Notification Connection Governance'
            : 'Managed Zalo Group Connections'}
        </h3>
      </div>

      {mode === 'super_admin' ? (
        <div className="ext-notif-notice ext-notif-notice--info" role="note">
          Modifying a teacher&apos;s class or saved-group connection is audited and notifies the
          owning teacher. Administrators can inspect or revoke connections, and cannot
          force-confirm a student&apos;s private Zalo connection.
        </div>
      ) : (
        <p className="ext-notif-muted">
          Recheck or revoke a linked Zalo group connection for your classes or saved student groups.
        </p>
      )}

      <form className="ext-notif-repair__fields" onSubmit={(e) => void handleLookup(e)}>
        <div className="ext-notif-field">
          <label htmlFor={kindSelectId} className="ext-notif-label">
            Target type
          </label>
          <select
            id={kindSelectId}
            className="ext-notif-input"
            value={entityKind}
            onChange={(e) => changeEntityKind(e.target.value as EntityKind)}
          >
            <option value="class">Class</option>
            <option value="saved_group">Saved student group</option>
            {mode === 'super_admin' ? <option value="student">Student (private)</option> : null}
          </select>
        </div>

        <div className="ext-notif-field">
          <label htmlFor={entityInputId} className="ext-notif-label">
            {entityKind === 'class'
              ? 'Class ID'
              : entityKind === 'saved_group'
                ? 'Saved group ID'
                : 'Student ID'}
          </label>
          <input
            id={entityInputId}
            type="text"
            className="ext-notif-input"
            placeholder={
              entityKind === 'class'
                ? 'e.g. class-10a'
                : entityKind === 'saved_group'
                  ? 'e.g. group-1'
                  : 'e.g. student-uid'
            }
            value={entityId}
            onChange={(e) => setEntityId(e.target.value)}
          />
        </div>

        <div className="ext-notif-field" style={{ alignSelf: 'end' }}>
          <button
            type="submit"
            className="ext-notif-btn ext-notif-btn--primary"
            disabled={lookup.status === 'loading' || revoking}
          >
            {lookup.status === 'loading' ? 'Checking...' : 'Check connection'}
          </button>
        </div>
      </form>

      {lookup.status === 'empty' ? (
        <p className="ext-notif-muted">No Zalo connection found for {lookup.entityId}.</p>
      ) : lookup.status === 'error' ? (
        <div role="alert" className="ext-notif-notice ext-notif-notice--error">
          {lookup.message}
        </div>
      ) : lookup.status === 'student_links' ? (
        <div className="ext-notif-options">
          <strong>Student: {lookup.entityId}</strong>
          {lookup.links.map((link) => (
            <ConnectionDetailsCard
              key={link.teacherBotConnectionId ?? link.teacherId}
              entityKind="student"
              entityId={lookup.entityId}
              connection={link}
              revoking={revoking}
              onRevoke={() => handleRevoke(link.teacherBotConnectionId)}
            />
          ))}
        </div>
      ) : lookup.status === 'ok' ? (
        <>
          {lookup.entityKind === 'student' ? (
            <p className="ext-notif-muted">Showing one connection. Check again to load all teacher-bot links.</p>
          ) : null}
          <ConnectionDetailsCard
            key={`${lookup.entityKind}:${lookup.entityId}`}
            entityKind={lookup.entityKind}
            entityId={lookup.entityId}
            connection={lookup.connection}
            revoking={revoking}
            onRevoke={handleRevoke}
          />
        </>
      ) : null}
    </section>
  );
}

export function ExternalConnectionManagePanel(props: ExternalConnectionManagePanelProps) {
  if (!externalNotificationClient.isEnabled()) {
    return null;
  }
  return <ExternalConnectionManagePanelInner {...props} />;
}
