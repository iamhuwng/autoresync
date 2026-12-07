import React, { createContext, useContext } from 'react';

export type BlankPillTone = 'ok' | 'missing-key' | 'word-limit' | 'reuse-conflict';

export interface BlankPillInfo {
  readonly interactionId: string;
  readonly questionLabel: string;
  readonly answerPreview: string;
  readonly synonymCount?: number;
  readonly caseSensitive?: boolean;
  readonly tone: BlankPillTone;
  readonly toneTooltip?: string;
  readonly isSelected?: boolean;
}

export interface BlankPillContextValue {
  readonly pillsByInteractionId: Readonly<Record<string, BlankPillInfo>>;
  readonly onBlankClick?: (interactionId: string, anchorEl: HTMLElement) => void;
  readonly disabled?: boolean;
}

const DEFAULT_CONTEXT: BlankPillContextValue = {
  pillsByInteractionId: {},
};

export const BlankPillContext = createContext<BlankPillContextValue>(DEFAULT_CONTEXT);

export interface BlankPillProviderProps {
  readonly value: BlankPillContextValue;
  readonly children: React.ReactNode;
}

export const BlankPillProvider: React.FC<BlankPillProviderProps> = ({ value, children }) => (
  <BlankPillContext.Provider value={value}>{children}</BlankPillContext.Provider>
);

export function useBlankPillContext(): BlankPillContextValue {
  return useContext(BlankPillContext);
}

export function useBlankPillInfo(interactionId: string): BlankPillInfo | undefined {
  const { pillsByInteractionId } = useContext(BlankPillContext);
  return pillsByInteractionId[interactionId];
}
