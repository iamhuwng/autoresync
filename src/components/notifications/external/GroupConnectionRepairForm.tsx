import type { ClientGroupEntityKind } from '@/services/externalNotifications';
import { FEATURE_IDS } from '@/config/featureRegistry';
import { GroupLinkCodeFlow } from './GroupLinkCodeFlow';

export interface GroupConnectionRepairFormProps {
  readonly targetKind: ClientGroupEntityKind;
  readonly entityId: string;
  readonly defaultDisplayName?: string;
  readonly onRepaired: () => void;
  readonly onCancel?: () => void;
}

export function GroupConnectionRepairForm({
  targetKind,
  entityId,
  defaultDisplayName = '',
  onRepaired,
  onCancel,
}: GroupConnectionRepairFormProps) {
  const entityLabel = targetKind === 'class' ? 'class' : 'saved group';

  return (
    <div
      className="ext-notif-repair"
      role="group"
      aria-label={`Repair ${entityLabel} Zalo group connection`}
      data-testid="group-connection-repair-form"
    >
      <div className="ext-notif-repair__title">Connect Zalo group in context</div>
      <p className="ext-notif-repair__hint">
        Link a Zalo group for this {entityLabel} using a one-time code without losing your homework draft.
      </p>

      <GroupLinkCodeFlow
        key={`${targetKind}:${entityId}`}
        targetKind={targetKind}
        entityId={entityId}
        defaultDisplayName={defaultDisplayName}
        trackingFeatureId={FEATURE_IDS.homework}
        onLinked={() => onRepaired()}
        onCancel={onCancel}
      />
    </div>
  );
}
