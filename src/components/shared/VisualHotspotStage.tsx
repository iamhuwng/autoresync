import React, { useEffect, useRef } from 'react';

export interface VisualHotspotPin {
  readonly id: string;
  readonly label: string;
  readonly x: number;
  readonly y: number;
}

export interface VisualHotspotStageProps {
  readonly imageUrl: string;
  readonly imageAlt: string;
  readonly pins: readonly VisualHotspotPin[];
  readonly activePinId: string;
  readonly interactive?: boolean;
  readonly disabled?: boolean;
  readonly stageRef?: React.RefObject<HTMLDivElement | null>;
  readonly testId?: string;
  readonly stageClassName?: string;
  readonly pinClassName?: string;
  readonly ariaLabel?: string;
  readonly onSelectPin: (pinId: string) => void;
  readonly onMovePin: (pinId: string, xPercent: number, yPercent: number, announce?: boolean) => void;
}

export const clampHotspotPercent = (value: number): number =>
  Number.isFinite(value) ? Math.max(0, Math.min(100, Math.round(value))) : 50;

export const computeHotspotPercentFromClient = (
  rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>,
  clientX: number,
  clientY: number,
): { readonly x: number; readonly y: number } | null => {
  if (rect.width <= 0 || rect.height <= 0) return null;
  return {
    x: clampHotspotPercent(((clientX - rect.left) / rect.width) * 100),
    y: clampHotspotPercent(((clientY - rect.top) / rect.height) * 100),
  };
};

/**
 * Shared interactive hotspot stage supporting click-to-place, pointer-drag repositioning,
 * and keyboard arrow nudging (1% / Shift+Arrow 5%) across Reading V2 and Listening V2.
 */
export const VisualHotspotStage: React.FC<VisualHotspotStageProps> = ({
  imageUrl,
  imageAlt,
  pins,
  activePinId,
  interactive = true,
  disabled = false,
  stageRef,
  testId,
  stageClassName = 'rv2-diagram-stage',
  pinClassName = 'rv2-diagram-pin',
  ariaLabel,
  onSelectPin,
  onMovePin,
}) => {
  const internalStageRef = useRef<HTMLDivElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const draggingPinIdRef = useRef<string | null>(null);
  const draggedMovedRef = useRef(false);
  const resetDragTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (resetDragTimerRef.current !== null) {
      clearTimeout(resetDragTimerRef.current);
      resetDragTimerRef.current = null;
    }
  }, []);

  const getCoordinateRect = (fallbackEl: HTMLElement | null): Pick<DOMRect, 'left' | 'top' | 'width' | 'height'> | null => {
    const imgRect = imageRef.current?.getBoundingClientRect();
    if (imgRect && imgRect.width > 0 && imgRect.height > 0) return imgRect;
    const stageRect = fallbackEl?.getBoundingClientRect();
    if (stageRect && stageRect.width > 0 && stageRect.height > 0) return stageRect;
    return null;
  };

  const setStageNode = (node: HTMLDivElement | null) => {
    internalStageRef.current = node;
    if (stageRef && 'current' in stageRef) {
      (stageRef as React.MutableRefObject<HTMLDivElement | null>).current = node;
    }
  };

  const handleStageClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (disabled || !interactive || !activePinId) return;
    if (draggedMovedRef.current) {
      draggedMovedRef.current = false;
      return;
    }
    const rect = getCoordinateRect(event.currentTarget);
    if (!rect) return;
    const coords = computeHotspotPercentFromClient(rect, event.clientX, event.clientY);
    if (!coords) return;
    onMovePin(activePinId, coords.x, coords.y, false);
  };

  const handleStageKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled || !interactive || !activePinId) return;
    const current = pins.find((pin) => pin.id === activePinId);
    if (!current) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onMovePin(activePinId, current.x, current.y, true);
      return;
    }
    const step = event.shiftKey ? 5 : 1;
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      onMovePin(activePinId, current.x, clampHotspotPercent(current.y - step));
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      onMovePin(activePinId, current.x, clampHotspotPercent(current.y + step));
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      onMovePin(activePinId, clampHotspotPercent(current.x - step), current.y);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      onMovePin(activePinId, clampHotspotPercent(current.x + step), current.y);
    }
  };

  const handlePinPointerDown = (pinId: string, event: React.PointerEvent<HTMLButtonElement>) => {
    if (disabled || !interactive) return;
    event.stopPropagation();
    onSelectPin(pinId);
    draggingPinIdRef.current = pinId;
    draggedMovedRef.current = false;
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // Synthetic pointer events in jsdom may not register active pointers.
    }
  };

  const handlePinPointerMove = (pinId: string, event: React.PointerEvent<HTMLButtonElement>) => {
    if (disabled || !interactive || draggingPinIdRef.current !== pinId) return;
    const rect = getCoordinateRect(internalStageRef.current);
    if (!rect) return;
    const coords = computeHotspotPercentFromClient(rect, event.clientX, event.clientY);
    if (!coords) return;
    draggedMovedRef.current = true;
    onMovePin(pinId, coords.x, coords.y, false);
  };

  const handlePinPointerUp = (pinId: string, event: React.PointerEvent<HTMLButtonElement>) => {
    if (draggingPinIdRef.current !== pinId) return;
    draggingPinIdRef.current = null;
    if (draggedMovedRef.current) {
      if (resetDragTimerRef.current !== null) {
        clearTimeout(resetDragTimerRef.current);
      }
      resetDragTimerRef.current = setTimeout(() => {
        draggedMovedRef.current = false;
        resetDragTimerRef.current = null;
      }, 0);
    }
    try {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    } catch {
      // Ignore release errors when pointer capture was not active.
    }
  };

  return (
    <div
      ref={setStageNode}
      className={`${stageClassName}${interactive ? '' : ' is-static'}`}
      data-testid={testId}
      tabIndex={interactive && !disabled ? 0 : -1}
      role={interactive ? 'application' : undefined}
      aria-label={interactive ? ariaLabel : undefined}
      onPointerDown={() => {
        draggedMovedRef.current = false;
      }}
      onClick={handleStageClick}
      onKeyDown={handleStageKeyDown}
    >
      <div style={{ position: 'relative', display: 'inline-block', maxWidth: '100%', lineHeight: 0 }}>
        <img ref={imageRef} src={imageUrl} alt={imageAlt} draggable={false} />
        {interactive &&
          pins.map((pin) => (
            <button
              key={pin.id}
              type="button"
              className={pinClassName}
              data-active={String(activePinId === pin.id)}
              style={{ left: `${pin.x}%`, top: `${pin.y}%`, touchAction: 'none' }}
              disabled={disabled}
              onPointerDown={(e) => handlePinPointerDown(pin.id, e)}
              onPointerMove={(e) => handlePinPointerMove(pin.id, e)}
              onPointerUp={(e) => handlePinPointerUp(pin.id, e)}
              onPointerCancel={(e) => handlePinPointerUp(pin.id, e)}
              onClick={(e) => {
                e.stopPropagation();
                draggedMovedRef.current = false;
                onSelectPin(pin.id);
              }}
            >
              {pin.label} ({pin.x}%, {pin.y}%)
            </button>
          ))}
      </div>
    </div>
  );
};
