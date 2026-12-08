import type { ReadingV2RuntimeState } from '../readingV2Runtime.types';
import { RUNTIME_STATES } from '../readingV2RuntimeHelpers';

interface ReadingV2RuntimeStateViewProps {
  readonly state: ReadingV2RuntimeState;
}

export function ReadingV2RuntimeStateView({ state }: ReadingV2RuntimeStateViewProps) {
  const stateCopy = RUNTIME_STATES[state];
  return (
    <main aria-label="Reading V2 runtime state">
      <h1>{stateCopy.title}</h1>
      <p>{stateCopy.message}</p>
    </main>
  );
}
