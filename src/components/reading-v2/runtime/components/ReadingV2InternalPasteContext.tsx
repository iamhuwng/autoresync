import { createContext, useContext, type ReactNode } from 'react';
import type { ReadingV2InternalCopyBuffer } from '../hooks/useReadingV2InternalCopyPaste';

export interface ReadingV2InternalPasteContextValue {
  readonly activeBuffer: ReadingV2InternalCopyBuffer | null;
  readonly focusedCompletionInteractionId: string | null;
  readonly onPasteIntoInteraction: (interactionId: string) => boolean;
}

const DEFAULT_VALUE: ReadingV2InternalPasteContextValue = {
  activeBuffer: null,
  focusedCompletionInteractionId: null,
  onPasteIntoInteraction: () => false,
};

const ReadingV2InternalPasteContext = createContext<ReadingV2InternalPasteContextValue>(DEFAULT_VALUE);

export function ReadingV2InternalPasteProvider({
  value,
  children,
}: {
  readonly value: ReadingV2InternalPasteContextValue;
  readonly children: ReactNode;
}) {
  return (
    <ReadingV2InternalPasteContext.Provider value={value}>
      {children}
    </ReadingV2InternalPasteContext.Provider>
  );
}

export function ReadingV2InternalPasteChip({
  interactionId,
  disabled,
}: {
  readonly interactionId: string;
  readonly disabled: boolean;
}) {
  const { activeBuffer, focusedCompletionInteractionId, onPasteIntoInteraction } = useContext(
    ReadingV2InternalPasteContext,
  );

  if (disabled || !activeBuffer || focusedCompletionInteractionId !== interactionId) {
    return null;
  }

  return (
    <button
      type="button"
      className="reading-v2-runtime__internal-paste-btn"
      data-reading-v2-internal-paste-btn="true"
      data-testid="reading-v2-internal-paste-btn"
      aria-label={`Paste "${activeBuffer.text}"`}
      title={`Paste "${activeBuffer.text}"`}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => onPasteIntoInteraction(interactionId)}
    >
      Paste &ldquo;{activeBuffer.text}&rdquo;
    </button>
  );
}
