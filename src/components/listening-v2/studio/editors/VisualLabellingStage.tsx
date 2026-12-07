import React from 'react';
import type { ListeningV2VisualLabellingGroup } from '../../../../types/listeningV2.types';
import type { DerivedListeningV2Numbering } from '../../../../services/listening-v2/listeningV2Numbering.service';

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

  const handleStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (editingLocked || group.presentation !== 'hotspot-drag' || !activeItemId) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = ((e.clientX - rect.left) / rect.width) * 100;
    const y = ((e.clientY - rect.top) / rect.height) * 100;
    onPlacePin(activeItemId, x, y);
  };

  const handleStageKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (editingLocked || group.presentation !== 'hotspot-drag' || !activeItemId) return;
    const currentItem = group.items.find((item) => item.interactionId === activeItemId);
    if (!currentItem) return;
    const curX = currentItem.hotspot?.x ?? 50;
    const curY = currentItem.hotspot?.y ?? 50;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onPlacePin(activeItemId, curX, curY, true);
      return;
    }
    const step = e.shiftKey ? 5 : 1;
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      onPlacePin(activeItemId, curX, curY - step);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      onPlacePin(activeItemId, curX, curY + step);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      onPlacePin(activeItemId, curX - step, curY);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      onPlacePin(activeItemId, curX + step, curY);
    }
  };

  return (
    <div className="lisv2-studio-vstage-wrap">
      <div className="lisv2-studio-vstage-bar">
        <span className="lisv2-prim-hint">
          Alt text:{' '}
          {group.imageAlt.trim()
            ? group.imageAlt
            : 'Missing image description (add via Upload / Change image)'}
        </span>
        {group.presentation === 'hotspot-drag' && group.imageUrl && (
          <span className="lisv2-prim-hint">
            Click image or use Arrow keys (Shift+Arrow for 5%) to position Q{activeQLabel}.
          </span>
        )}
      </div>

      {group.imageUrl ? (
        <div
          ref={stageRef}
          className={`lisv2-studio-vstage${group.presentation !== 'hotspot-drag' ? ' is-static' : ''}`}
          data-testid={`lisv2-studio-hotspot-stage-${group.taskGroupId}`}
          tabIndex={group.presentation === 'hotspot-drag' ? 0 : -1}
          role={group.presentation === 'hotspot-drag' ? 'application' : undefined}
          aria-label={
            group.presentation === 'hotspot-drag'
              ? `Hotspot stage for Q${activeQLabel}. Press Enter or Space to place at center, Arrow keys to nudge by 1%, Shift+Arrow by 5%.`
              : undefined
          }
          onClick={handleStageClick}
          onKeyDown={handleStageKeyDown}
        >
          <img src={group.imageUrl} alt={group.imageAlt || 'Visual preview'} />
          {group.presentation === 'hotspot-drag' &&
            group.items.map((item) => {
              const qLabel = numbering.byInteractionId[item.interactionId]?.displayRange ?? '?';
              const x = item.hotspot?.x ?? 50;
              const y = item.hotspot?.y ?? 50;
              return (
                <button
                  key={item.interactionId}
                  type="button"
                  className="lisv2-studio-vstage-pin"
                  data-active={String(activeItemId === item.interactionId)}
                  style={{ left: `${x}%`, top: `${y}%` }}
                  disabled={editingLocked}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectItem(item.interactionId);
                  }}
                >
                  Q{qLabel} ({x}%, {y}%)
                </button>
              );
            })}
        </div>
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
