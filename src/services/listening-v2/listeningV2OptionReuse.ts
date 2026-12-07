export interface OptionReuseEntry {
  readonly id: string;
  readonly acceptedLabels: readonly string[];
}

export interface OptionReuseConflictComponent {
  readonly ids: readonly string[];
  readonly labels: readonly string[];
}

export interface OptionReuseConflictResult {
  readonly hasConflict: boolean;
  readonly conflictingIds: readonly string[];
  readonly conflictingLabels: readonly string[];
  readonly components: readonly OptionReuseConflictComponent[];
}

interface NormalizedEntry {
  readonly id: string;
  readonly originalIndex: number;
  readonly labels: readonly string[];
}

const DEFAULT_MAX_EXACT_ITEMS = 64;

function normalizeEntries(entries: readonly OptionReuseEntry[]): NormalizedEntry[] {
  const normalized: NormalizedEntry[] = [];
  entries.forEach((entry, originalIndex) => {
    const uniqueLabels = Array.from(
      new Set(
        entry.acceptedLabels
          .map((label) => label.trim().toUpperCase())
          .filter(Boolean),
      ),
    );
    if (uniqueLabels.length > 0) {
      normalized.push({ id: entry.id, originalIndex, labels: uniqueLabels });
    }
  });
  return normalized;
}

function partitionConnectedComponents(entries: readonly NormalizedEntry[]): NormalizedEntry[][] {
  const labelToEntries = new Map<string, number[]>();
  entries.forEach((entry, idx) => {
    for (const label of entry.labels) {
      const list = labelToEntries.get(label);
      if (list) list.push(idx);
      else labelToEntries.set(label, [idx]);
    }
  });

  const visited = new Set<number>();
  const components: NormalizedEntry[][] = [];
  for (let i = 0; i < entries.length; i += 1) {
    if (visited.has(i)) continue;
    const queue = [i];
    visited.add(i);
    const compIndices: number[] = [];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      compIndices.push(cur);
      for (const label of entries[cur]!.labels) {
        for (const neighbor of labelToEntries.get(label) ?? []) {
          if (!visited.has(neighbor)) {
            visited.add(neighbor);
            queue.push(neighbor);
          }
        }
      }
    }
    compIndices.sort((a, b) => a - b);
    components.push(compIndices.map((idx) => entries[idx]!));
  }
  return components;
}

function findComponentConflict(
  component: readonly NormalizedEntry[],
  maxExactItems: number,
): OptionReuseConflictComponent | null {
  if (component.length <= 1) return null;

  if (component.length > maxExactItems) {
    const allLabels = Array.from(new Set(component.flatMap((e) => e.labels)));
    if (allLabels.length < component.length) {
      return { ids: component.map((e) => e.id), labels: allLabels };
    }
    return null;
  }

  // Kuhn's maximum bipartite matching: left = component items, right = option labels.
  const matchRight = new Map<string, number>();
  const matchLeft = new Array<string | null>(component.length).fill(null);

  const tryAugment = (leftIdx: number, visitedRight: Set<string>): boolean => {
    for (const label of component[leftIdx]!.labels) {
      if (visitedRight.has(label)) continue;
      visitedRight.add(label);
      const owner = matchRight.get(label);
      if (owner === undefined || tryAugment(owner, visitedRight)) {
        matchRight.set(label, leftIdx);
        matchLeft[leftIdx] = label;
        return true;
      }
    }
    return false;
  };

  let matchedCount = 0;
  for (let i = 0; i < component.length; i += 1) {
    if (tryAugment(i, new Set<string>())) {
      matchedCount += 1;
    }
  }

  if (matchedCount === component.length) {
    return null;
  }

  // König / Hall alternating-tree search from all unmatched left vertices
  // pinpoints the exact minimal over-constrained subset S where |N(S)| < |S|.
  const reachedLeft = new Set<number>();
  const reachedLabels = new Set<string>();
  const queue: number[] = [];

  for (let i = 0; i < component.length; i += 1) {
    if (matchLeft[i] === null) {
      reachedLeft.add(i);
      queue.push(i);
    }
  }

  while (queue.length > 0) {
    const u = queue.shift()!;
    for (const label of component[u]!.labels) {
      if (reachedLabels.has(label)) continue;
      reachedLabels.add(label);
      const matchedLeftIdx = matchRight.get(label);
      if (matchedLeftIdx !== undefined && !reachedLeft.has(matchedLeftIdx)) {
        reachedLeft.add(matchedLeftIdx);
        queue.push(matchedLeftIdx);
      }
    }
  }

  const conflictingEntries = Array.from(reachedLeft)
    .sort((a, b) => a - b)
    .map((idx) => component[idx]!);

  return {
    ids: conflictingEntries.map((entry) => entry.id),
    labels: Array.from(reachedLabels),
  };
}

/**
 * Shared pure helper used by both `listeningV2Validation.service.ts` and
 * `listeningV2ImportAnswerCompiler.ts` to detect unsatisfiable distinct-option
 * assignments when `allowReuse` is false.
 */
export function findOptionReuseConflicts(
  entries: readonly OptionReuseEntry[],
  options?: { readonly maxExactItems?: number },
): OptionReuseConflictResult {
  const maxExactItems = options?.maxExactItems ?? DEFAULT_MAX_EXACT_ITEMS;
  const normalized = normalizeEntries(entries);
  if (normalized.length <= 1) {
    return { hasConflict: false, conflictingIds: [], conflictingLabels: [], components: [] };
  }

  const components: OptionReuseConflictComponent[] = [];
  for (const comp of partitionConnectedComponents(normalized)) {
    const conflict = findComponentConflict(comp, maxExactItems);
    if (conflict) components.push(conflict);
  }

  if (components.length === 0) {
    return { hasConflict: false, conflictingIds: [], conflictingLabels: [], components: [] };
  }

  const idSet = new Set<string>();
  const labelSet = new Set<string>();
  for (const comp of components) {
    for (const id of comp.ids) idSet.add(id);
    for (const label of comp.labels) labelSet.add(label);
  }

  return {
    hasConflict: true,
    conflictingIds: normalized.filter((e) => idSet.has(e.id)).map((e) => e.id),
    conflictingLabels: Array.from(labelSet),
    components,
  };
}
