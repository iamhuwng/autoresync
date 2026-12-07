import { useId, useState } from 'react';
import {
  externalNotificationClient,
  type ClientGroupEntityKind,
} from '@/services/externalNotifications';
import { toast } from '@/components/modern/ToastNotification';
import { FEATURE_IDS } from '@/config/featureRegistry';
import { useFeatureTracking } from '@/hooks/useFeatureTracking';

export interface GroupConnectionRepairFormProps {
  readonly targetKind: ClientGroupEntityKind;
  readonly entityId: string;
  readonly defaultDisplayName?: string;
  readonly onRepaired: () => void;
  readonly onCancel?: () => void;
}

function GroupConnectionRepairFields({
  destinationId,
  displayName,
  submitting,
  fieldError,
  onDestinationChange,
  onDisplayNameChange,
}: {
  destinationId: string;
  displayName: string;
  submitting: boolean;
  fieldError: string | null;
  onDestinationChange: (value: string) => void;
  onDisplayNameChange: (value: string) => void;
}) {
  const destinationInputId = useId();
  const displayNameInputId = useId();
  return (
    <div className="ext-notif-repair__fields">
      <div className="ext-notif-field">
        <label htmlFor={destinationInputId} className="ext-notif-label">
          Zalo group chat ID <span aria-hidden="true">*</span>
        </label>
        <input
          id={destinationInputId}
          type="text"
          className="ext-notif-input"
          placeholder="e.g. zalo-group-10a"
          value={destinationId}
          onChange={(event) => onDestinationChange(event.target.value)}
          disabled={submitting}
          aria-invalid={Boolean(fieldError)}
        />
      </div>

      <div className="ext-notif-field">
        <label htmlFor={displayNameInputId} className="ext-notif-label">
          Group display name
        </label>
        <input
          id={displayNameInputId}
          type="text"
          className="ext-notif-input"
          placeholder="e.g. Class 10A Zalo"
          value={displayName}
          onChange={(event) => onDisplayNameChange(event.target.value)}
          disabled={submitting}
        />
      </div>
    </div>
  );
}

export function GroupConnectionRepairForm({
  targetKind,
  entityId,
  defaultDisplayName = '',
  onRepaired,
  onCancel,
}: GroupConnectionRepairFormProps) {
  const { trackAction } = useFeatureTracking(FEATURE_IDS.homework, { trackPageView: false });

  const [destinationId, setDestinationId] = useState('');
  const [displayName, setDisplayName] = useState(defaultDisplayName);
  const [submitting, setSubmitting] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);

  const entityLabel = targetKind === 'class' ? 'class' : 'saved group';

  const handleSave = async () => {
    trackAction('externalNotificationRepairGroupConnection', { targetKind, entityId });
    const trimmedDestination = destinationId.trim();
    if (!trimmedDestination) {
      setFieldError('Enter the Zalo group chat ID to connect this destination.');
      return;
    }

    setFieldError(null);
    setSubmitting(true);
    try {
      const trimmedName = displayName.trim();
      const result = await externalNotificationClient.upsertConnection({
        targetKind,
        entityId,
        destinationId: trimmedDestination,
        displayName: trimmedName || undefined,
        status: 'verified',
      });
      if (!result.ok) {
        const message = result.error || `Could not link Zalo group for this ${entityLabel}.`;
        setFieldError(message);
        toast.error(message);
        return;
      }

      toast.success(
        `Linked Zalo group "${trimmedName || trimmedDestination}" for this ${entityLabel}.`,
      );
      setDestinationId('');
      onRepaired();
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : `Could not link Zalo group for this ${entityLabel}.`;
      setFieldError(message);
      toast.error(message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="ext-notif-repair"
      role="group"
      aria-label={`Repair ${entityLabel} Zalo group connection`}
      data-testid="group-connection-repair-form"
    >
      <div className="ext-notif-repair__title">Connect Zalo group in context</div>
      <p className="ext-notif-repair__hint">
        Link the verified Zalo group chat ID for this {entityLabel} without losing your homework draft.
      </p>

      <GroupConnectionRepairFields
        destinationId={destinationId}
        displayName={displayName}
        submitting={submitting}
        fieldError={fieldError}
        onDestinationChange={(value) => {
          setDestinationId(value);
          setFieldError(null);
        }}
        onDisplayNameChange={setDisplayName}
      />

      {fieldError ? (
        <p role="alert" className="ext-notif-field-error">
          {fieldError}
        </p>
      ) : null}

      <div className="ext-notif-repair__actions">
        {onCancel ? (
          <button
            type="button"
            className="ext-notif-btn ext-notif-btn--ghost"
            onClick={onCancel}
            disabled={submitting}
          >
            Cancel
          </button>
        ) : null}
        <button
          type="button"
          className="ext-notif-btn ext-notif-btn--primary"
          onClick={() => void handleSave()}
          disabled={submitting}
        >
          {submitting ? 'Connecting...' : 'Save Zalo group'}
        </button>
      </div>
    </div>
  );
}
