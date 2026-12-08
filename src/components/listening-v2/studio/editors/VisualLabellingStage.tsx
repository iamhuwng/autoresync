import React from 'react';
import type { ListeningV2VisualLabellingGroup } from '../../../../types/listeningV2.types';
import type { DerivedListeningV2Numbering } from '../../../../services/listening-v2/listeningV2Numbering.service';
import { VisualHotspotStage } from '../../../shared/VisualHotspotStage';

export interface VisualLabellingStageProps {
  readonly group: ListeningV2VisualLabellingGroup;
  readonly numbering: DerivedListeningV2Numbering;
  readonly activeItemId: string;
  readonly stageRef: React.RefObject<HTMLDivElement | null>;
  readonly editingLocked: boolean;
  readonly onSelectItem: (interactionId: string) => void;
  readonly onPlacePin: (interactionId: string, x: number, y: number, announce?: boolean) => void;
  readonly onOpenImagePopover: () => void;
}

export const VisualLabellingStage: React.FC<VisualLabellingStageProps> = ({
  group,
  numbering,
  activeItemId,
  stageRef,
  editingLocked,
  onSelectItem,
  onPlacePin,
  onOpenImagePopover,
}) => {
  const activeQLabel = numbering.byInteractionId[activeItemId]?.displayRange ?? '?';
  const interactive = group.presentation === 'hotspot-drag';
  const pins = group.items.map((item) => ({
    id: item.interactionId,
    label: `Q${numbering.byInteractionId[item.interactionId]?.displayRange ?? '?'}`,
    x: item.hotspot?.x ?? 50,
    y: item.hotspot?.y ?? 50,
  }));

  return (
    <div className="lisv2-studio-vstage-wrap">
      <div className="lisv2-studio-vstage-bar">
        <span className="lisv2-prim-hint">
          Alt text:{' '}
          {group.imageAlt.trim()
            ? group.imageAlt
            : 'Missing image description (add via Upload / Change image)'}
        </span>
        {interactive && group.imageUrl && (
          <span className="lisv2-prim-hint">
            Click image or use Arrow keys (Shift+Arrow for 5%) to position Q{activeQLabel}.
          </span>
        )}
      </div>

      {group.imageUrl ? (
        <VisualHotspotStage
          imageUrl={group.imageUrl}
          imageAlt={group.imageAlt || 'Visual preview'}
          pins={pins}
          activePinId={activeItemId}
          interactive={interactive}
          disabled={editingLocked}
          stageRef={stageRef}
          testId={`lisv2-studio-hotspot-stage-${group.taskGroupId}`}
          stageClassName="lisv2-studio-vstage"
          pinClassName="lisv2-studio-vstage-pin"
          ariaLabel={`Hotspot stage for Q${activeQLabel}. Press Enter or Space to place at center, Arrow keys to nudge by 1%, Shift+Arrow by 5%.`}
          onSelectPin={onSelectItem}
          onMovePin={onPlacePin}
        />
      ) : (
        <div className="lisv2-studio-vstage-empty">
          <span>No image attached yet.</span>
          <button
            type="button"
            className="lisv2-studio-btn"
            disabled={editingLocked}
            onClick={onOpenImagePopover}
          >
            Upload / Change image
          </button>
        </div>
      )}
    </div>
  );
};
