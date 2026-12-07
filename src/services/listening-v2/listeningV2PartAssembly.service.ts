import type {
  ListeningV2Document,
  ListeningV2Interaction,
  ListeningV2OptionSet,
  ListeningV2Part,
  ListeningV2PartLibraryPin,
  ListeningV2PartNumber,
  ListeningV2TaskGroup,
} from '../../types/listeningV2.types';
import {
  collectListeningV2GroupOptionSetIds,
  remapListeningV2TaskGroup,
  type ListeningV2PartRef,
} from './listeningV2PartPackages.service';
import type { ListeningV2MaterialMetadata } from './listeningV2Publish.types';
import {
  validateListeningV2Document,
  type ListeningV2ReviewIssue,
  type ListeningV2ValidationReport,
} from './listeningV2Validation.service';

export interface ListeningV2SlotUpgradeNotice {
  readonly slot: ListeningV2PartNumber;
  readonly partMaterialId: string;
  readonly pinnedVersionId: string;
  readonly pinnedVersionNumber?: number;
  readonly latestVersionId: string;
  readonly latestVersionNumber: number;
  readonly title: string;
  readonly archived: boolean;
}

export function isSafeVisualUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed || !/^https:\/\//iu.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export function isTempVisualUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  try {
    const parsed = trimmed.startsWith('/')
      ? new URL(trimmed, 'https://placeholder.invalid')
      : new URL(trimmed);
    let decodedPath = parsed.pathname;
    try {
      decodedPath = decodeURIComponent(parsed.pathname);
    } catch {
      // Keep raw pathname if malformed percent-encoding.
    }
    const normalized = decodedPath.toLowerCase();
    return normalized.includes('/temp/') || normalized === '/temp';
  } catch {
    return false;
  }
}

function validateOptionSetImageUrls(
  document: ListeningV2Document,
  optionSetId: string,
  slot: ListeningV2PartNumber,
  taskGroupId: string,
  seenOptionSets: Set<string>,
  issues: ListeningV2ReviewIssue[],
): void {
  if (seenOptionSets.has(optionSetId)) return;
  seenOptionSets.add(optionSetId);
  const optionSet = document.optionSets[optionSetId];
  if (!optionSet) return;
  for (const item of optionSet.items) {
    const rawUrl = item.imageUrl?.trim();
    if (!rawUrl) continue;
    if (isTempVisualUrl(rawUrl)) {
      issues.push({
        code: 'ASSEMBLY_TEMP_VISUAL_URL',
        severity: 'publish-blocker',
        partNumber: slot,
        taskGroupId,
        optionSetId,
        message: `Option "${item.label || '?'}" in option set "${optionSetId}" uses a temporary upload URL (/temp/). Re-upload the image before publishing.`,
      });
    } else if (!isSafeVisualUrl(rawUrl)) {
      issues.push({
        code: 'option-image-unsafe-url',
        severity: 'publish-blocker',
        partNumber: slot,
        taskGroupId,
        optionSetId,
        message: `Option "${item.label || '?'}" in option set "${optionSetId}" requires a valid https:// image URL.`,
      });
    }
  }
}

export function validateListeningV2VisualUrls(
  document: ListeningV2Document,
): readonly ListeningV2ReviewIssue[] {
  const issues: ListeningV2ReviewIssue[] = [];
  const seenOptionSets = new Set<string>();
  document.parts.forEach((part, index) => {
    const slot = (index + 1) as ListeningV2PartNumber;
    for (const groupId of part.taskGroupIds) {
      const group = document.taskGroups[groupId];
      if (!group) continue;
      if (group.taskType === 'visual-labelling') {
        if (isTempVisualUrl(group.imageUrl)) {
          issues.push({
            code: 'ASSEMBLY_TEMP_VISUAL_URL',
            severity: 'publish-blocker',
            partNumber: slot,
            taskGroupId: groupId,
            message: `Visual labelling group "${groupId}" uses a temporary upload URL (/temp/). Re-upload the image before publishing.`,
          });
        } else if (!isSafeVisualUrl(group.imageUrl)) {
          issues.push({
            code: 'ASSEMBLY_INVALID_VISUAL_URL',
            severity: 'publish-blocker',
            partNumber: slot,
            taskGroupId: groupId,
            message: `Visual labelling group "${groupId}" requires a valid https:// image URL.`,
          });
        }
      }
      for (const optionSetId of collectListeningV2GroupOptionSetIds(group)) {
        validateOptionSetImageUrls(document, optionSetId, slot, groupId, seenOptionSets, issues);
      }
      if (!(group.taskType === 'visual-labelling' && group.presentation === 'text-entry')) {
        for (const interactionId of group.interactionIds) {
          const optionSetId = document.interactions[interactionId]?.optionSetId;
          if (optionSetId) {
            validateOptionSetImageUrls(document, optionSetId, slot, groupId, seenOptionSets, issues);
          }
        }
      }
    }
  });
  return issues;
}

export function validateListeningV2StudioDocument(
  document: ListeningV2Document,
  scopeMode: 'full-test' | 'part',
  options?: { readonly isPublishedMaster?: boolean },
): ListeningV2ValidationReport {
  const populatedParts = document.parts.filter((p) => p.taskGroupIds.length > 0);
  const isStandalonePart = scopeMode === 'part' || (!options?.isPublishedMaster && populatedParts.length === 1);
  const base = validateListeningV2Document(document, { isStandalonePart });
  const extraBlockers: ListeningV2ReviewIssue[] = [
    ...(scopeMode === 'full-test'
      ? validateListeningV2CrossPartAssembly(document)
      : validateListeningV2VisualUrls(document)),
  ].filter((issue) => issue.severity === 'publish-blocker');
  if (options?.isPublishedMaster && populatedParts.length < 2) {
    extraBlockers.push({
      code: 'MASTER_MIN_PARTS_REQUIRED',
      severity: 'publish-blocker',
      message: 'Published Listening full tests require at least 2 populated Parts.',
    });
  }
  if (!extraBlockers.length) return base;
  const blockers = [...base.blockers, ...extraBlockers];
  return { ...base, canPublish: false, blockers, issues: [...base.issues, ...extraBlockers] };
}

/** Validates slot ordering (1-4), cross-Part ID uniqueness, and visual URL safety at publish time. */
export function validateListeningV2CrossPartAssembly(
  document: ListeningV2Document,
): readonly ListeningV2ReviewIssue[] {
  const issues: ListeningV2ReviewIssue[] = [];
  if (document.parts.length !== 4) {
    issues.push({
      code: 'ASSEMBLY_SLOT_COUNT',
      severity: 'publish-blocker',
      message: 'A Listening V2 document must contain exactly 4 ordered Part slots.',
    });
    return issues;
  }
  const seenPartIds = new Set<string>();
  const seenPinnedMaterials = new Map<string, ListeningV2PartNumber>();
  const groupOwner = new Map<string, ListeningV2PartNumber>();
  const interactionOwner = new Map<string, ListeningV2PartNumber>();
  const optionSetOwner = new Map<string, ListeningV2PartNumber>();

  document.parts.forEach((part, index) => {
    const expectedSlot = (index + 1) as ListeningV2PartNumber;
    if (part.libraryPin?.partMaterialId) {
      const priorPinSlot = seenPinnedMaterials.get(part.libraryPin.partMaterialId);
      if (priorPinSlot !== undefined) {
        issues.push({
          code: 'ASSEMBLY_DUPLICATE_PART_REF',
          severity: 'publish-blocker',
          partNumber: expectedSlot,
          message: `Part ${expectedSlot} reuses the same Library Part as Part ${priorPinSlot}. Each slot must reference a distinct Listening Part.`,
        });
      } else {
        seenPinnedMaterials.set(part.libraryPin.partMaterialId, expectedSlot);
      }
    }
    if (part.partNumber !== expectedSlot) {
      issues.push({
        code: 'ASSEMBLY_SLOT_ORDER',
        severity: 'publish-blocker',
        partNumber: expectedSlot,
        message: `Part slot ${expectedSlot} has mismatched partNumber (${part.partNumber}).`,
      });
    }
    if (!part.partId.trim() || seenPartIds.has(part.partId)) {
      issues.push({
        code: 'ASSEMBLY_DUPLICATE_PART_ID',
        severity: 'publish-blocker',
        partNumber: expectedSlot,
        message: `Part ${expectedSlot} has a missing or duplicate partId "${part.partId}".`,
      });
    }
    seenPartIds.add(part.partId);

    for (const groupId of part.taskGroupIds) {
      const prior = groupOwner.get(groupId);
      if (prior !== undefined && prior !== expectedSlot) {
        issues.push({
          code: 'ASSEMBLY_DUPLICATE_GROUP_ID',
          severity: 'publish-blocker',
          partNumber: expectedSlot,
          taskGroupId: groupId,
          message: `Task group "${groupId}" collides with Part ${prior}.`,
        });
      }
      groupOwner.set(groupId, expectedSlot);
      const group = document.taskGroups[groupId];
      if (!group) continue;
      for (const optionSetId of collectListeningV2GroupOptionSetIds(group)) {
        const priorOpt = optionSetOwner.get(optionSetId);
        if (priorOpt !== undefined && priorOpt !== expectedSlot) {
          issues.push({
            code: 'ASSEMBLY_DUPLICATE_OPTION_SET_ID',
            severity: 'publish-blocker',
            partNumber: expectedSlot,
            optionSetId,
            message: `Option set "${optionSetId}" collides with Part ${priorOpt}.`,
          });
        }
        optionSetOwner.set(optionSetId, expectedSlot);
      }
      for (const interactionId of group.interactionIds) {
        const priorInt = interactionOwner.get(interactionId);
        if (priorInt !== undefined && priorInt !== expectedSlot) {
          issues.push({
            code: 'ASSEMBLY_DUPLICATE_INTERACTION_ID',
            severity: 'publish-blocker',
            partNumber: expectedSlot,
            interactionId,
            message: `Interaction "${interactionId}" collides with Part ${priorInt}.`,
          });
        }
        interactionOwner.set(interactionId, expectedSlot);
        const interaction = document.interactions[interactionId];
        if (interaction?.optionSetId) {
          const priorOpt = optionSetOwner.get(interaction.optionSetId);
          if (priorOpt !== undefined && priorOpt !== expectedSlot) {
            issues.push({
              code: 'ASSEMBLY_DUPLICATE_OPTION_SET_ID',
              severity: 'publish-blocker',
              partNumber: expectedSlot,
              optionSetId: interaction.optionSetId,
              message: `Option set "${interaction.optionSetId}" collides with Part ${priorOpt}.`,
            });
          }
          optionSetOwner.set(interaction.optionSetId, expectedSlot);
        }
      }
    }
  });
  issues.push(...validateListeningV2VisualUrls(document));
  return issues;
}

function makeUniqueId(id: string, used: Set<string>, slot: ListeningV2PartNumber): string {
  if (!used.has(id)) {
    used.add(id);
    return id;
  }
  let candidate = `s${slot}_${id}`;
  let suffix = 2;
  while (used.has(candidate)) {
    candidate = `s${slot}_${suffix}_${id}`;
    suffix += 1;
  }
  used.add(candidate);
  return candidate;
}

/** Inserts a published Library Part into the chosen slot, remapping any colliding IDs cleanly. */
export function insertLibraryPartIntoSlot(
  doc: ListeningV2Document,
  slot: ListeningV2PartNumber,
  partDoc: ListeningV2Document,
  pin: ListeningV2PartLibraryPin,
): ListeningV2Document {
  const sourcePart = partDoc.parts[0];
  if (!sourcePart) throw new Error('Library Part package is missing Part 1.');

  const retainedParts = doc.parts.filter((p) => p.partNumber !== slot);
  const usedPartIds = new Set(retainedParts.map((p) => p.partId));
  const usedGroupIds = new Set<string>();
  const usedIntIds = new Set<string>();
  const usedOptIds = new Set<string>();
  const nextTaskGroups: Record<string, ListeningV2TaskGroup> = {};
  const nextInteractions: Record<string, ListeningV2Interaction> = {};
  const nextOptionSets: Record<string, ListeningV2OptionSet> = {};

  for (const part of retainedParts) {
    for (const gid of part.taskGroupIds) {
      const group = doc.taskGroups[gid];
      if (!group) continue;
      usedGroupIds.add(gid);
      nextTaskGroups[gid] = group;
      for (const oid of collectListeningV2GroupOptionSetIds(group)) {
        if (doc.optionSets[oid]) {
          usedOptIds.add(oid);
          nextOptionSets[oid] = doc.optionSets[oid]!;
        }
      }
      for (const iid of group.interactionIds) {
        const interaction = doc.interactions[iid];
        if (!interaction) continue;
        usedIntIds.add(iid);
        nextInteractions[iid] = interaction;
        if (interaction.optionSetId && doc.optionSets[interaction.optionSetId]) {
          usedOptIds.add(interaction.optionSetId);
          nextOptionSets[interaction.optionSetId] = doc.optionSets[interaction.optionSetId]!;
        }
      }
    }
  }

  const nextPartId = makeUniqueId(sourcePart.partId, usedPartIds, slot);
  const groupMap = new Map<string, string>();
  const intMap = new Map<string, string>();
  const optMap = new Map<string, string>();

  for (const gid of sourcePart.taskGroupIds) {
    groupMap.set(gid, makeUniqueId(gid, usedGroupIds, slot));
    const group = partDoc.taskGroups[gid];
    if (!group) continue;
    for (const oid of collectListeningV2GroupOptionSetIds(group)) {
      if (!optMap.has(oid)) optMap.set(oid, makeUniqueId(oid, usedOptIds, slot));
    }
    for (const iid of group.interactionIds) {
      if (!intMap.has(iid)) intMap.set(iid, makeUniqueId(iid, usedIntIds, slot));
      const interaction = partDoc.interactions[iid];
      if (interaction?.optionSetId && !optMap.has(interaction.optionSetId)) {
        optMap.set(interaction.optionSetId, makeUniqueId(interaction.optionSetId, usedOptIds, slot));
      }
    }
  }

  for (const gid of sourcePart.taskGroupIds) {
    const group = partDoc.taskGroups[gid];
    if (!group) continue;
    const remapped = remapListeningV2TaskGroup(group, nextPartId, groupMap, intMap, optMap);
    nextTaskGroups[remapped.taskGroupId] = remapped;
    for (const iid of group.interactionIds) {
      const interaction = partDoc.interactions[iid];
      if (!interaction) continue;
      const nextId = intMap.get(iid) ?? iid;
      nextInteractions[nextId] = {
        ...interaction,
        interactionId: nextId,
        taskGroupId: remapped.taskGroupId,
        partId: nextPartId,
        ...(interaction.optionSetId ? { optionSetId: optMap.get(interaction.optionSetId) ?? interaction.optionSetId } : {}),
      };
    }
  }

  for (const [oldOptId, newOptId] of optMap.entries()) {
    const opt = partDoc.optionSets[oldOptId];
    if (opt) nextOptionSets[newOptId] = { ...opt, optionSetId: newOptId };
  }

  const insertedPart: ListeningV2Part = {
    ...sourcePart,
    partId: nextPartId,
    partNumber: slot,
    taskGroupIds: sourcePart.taskGroupIds.map((gid) => groupMap.get(gid) ?? gid),
    libraryPin: pin,
  };
  const nextParts = doc.parts.map((part) => (part.partNumber === slot ? insertedPart : part)) as unknown as ListeningV2Document['parts'];
  return {
    ...doc,
    parts: nextParts,
    taskGroups: nextTaskGroups,
    interactions: nextInteractions,
    optionSets: nextOptionSets,
  };
}

export async function checkSlotPartUpgrades(
  doc: ListeningV2Document,
  partRefs: readonly ListeningV2PartRef[] | undefined,
  readMetadata: (partMaterialId: string) => Promise<ListeningV2MaterialMetadata | null>,
): Promise<readonly ListeningV2SlotUpgradeNotice[]> {
  const notices: ListeningV2SlotUpgradeNotice[] = [];
  await Promise.all(doc.parts.map(async (part) => {
    const refPin = partRefs?.find((entry) => entry.slot === part.partNumber);
    const partMaterialId = part.libraryPin?.partMaterialId ?? refPin?.partMaterialId;
    const pinnedVersionId = part.libraryPin?.versionId ?? refPin?.versionId;
    if (!partMaterialId || !pinnedVersionId) return;
    const meta = await readMetadata(partMaterialId).catch(() => null);
    if (!meta || meta.materialKind !== 'listening-v2-part') return;
    if (meta.state === 'archived') {
      notices.push({
        slot: part.partNumber,
        partMaterialId,
        pinnedVersionId,
        pinnedVersionNumber: part.libraryPin?.versionNumber,
        latestVersionId: meta.latestVersionId ?? pinnedVersionId,
        latestVersionNumber: meta.latestVersionNumber ?? 0,
        title: meta.title,
        archived: true,
      });
      return;
    }
    if (meta.state === 'published' && meta.latestVersionId && meta.latestVersionId !== pinnedVersionId) {
      notices.push({
        slot: part.partNumber,
        partMaterialId,
        pinnedVersionId,
        pinnedVersionNumber: part.libraryPin?.versionNumber,
        latestVersionId: meta.latestVersionId,
        latestVersionNumber: meta.latestVersionNumber ?? 0,
        title: meta.title,
        archived: false,
      });
    }
  }));
  return notices.sort((a, b) => a.slot - b.slot);
}

/** Swaps two Part slots (1–4) while keeping partNumber aligned to slot index. */
export function swapListeningV2PartSlots(
  doc: ListeningV2Document,
  fromSlot: ListeningV2PartNumber,
  toSlot: ListeningV2PartNumber,
): ListeningV2Document {
  if (fromSlot === toSlot) return doc;
  const fromPart = doc.parts.find((p) => p.partNumber === fromSlot);
  const toPart = doc.parts.find((p) => p.partNumber === toSlot);
  if (!fromPart || !toPart) return doc;
  const nextParts = doc.parts.map((part) => {
    if (part.partNumber === fromSlot) return { ...toPart, partNumber: fromSlot };
    if (part.partNumber === toSlot) return { ...fromPart, partNumber: toSlot };
    return part;
  }) as unknown as ListeningV2Document['parts'];
  return { ...doc, parts: nextParts };
}

/** Clears a Part slot's groups, audio, transcript, and library pin, pruning orphaned collections. */
export function clearListeningV2PartSlot(
  doc: ListeningV2Document,
  slot: ListeningV2PartNumber,
): ListeningV2Document {
  const retainedParts = doc.parts.filter((p) => p.partNumber !== slot);
  const nextTaskGroups: Record<string, ListeningV2TaskGroup> = {};
  const nextInteractions: Record<string, ListeningV2Interaction> = {};
  const nextOptionSets: Record<string, ListeningV2OptionSet> = {};
  for (const part of retainedParts) {
    for (const gid of part.taskGroupIds) {
      const group = doc.taskGroups[gid];
      if (!group) continue;
      nextTaskGroups[gid] = group;
      for (const oid of collectListeningV2GroupOptionSetIds(group)) {
        if (doc.optionSets[oid]) nextOptionSets[oid] = doc.optionSets[oid]!;
      }
      for (const iid of group.interactionIds) {
        const interaction = doc.interactions[iid];
        if (!interaction) continue;
        nextInteractions[iid] = interaction;
        if (interaction.optionSetId && doc.optionSets[interaction.optionSetId]) {
          nextOptionSets[interaction.optionSetId] = doc.optionSets[interaction.optionSetId]!;
        }
      }
    }
  }
  const nextParts = doc.parts.map((part) => (
    part.partNumber === slot
      ? { partId: `part-${slot}`, partNumber: slot, title: '', taskGroupIds: [] }
      : part
  )) as unknown as ListeningV2Document['parts'];
  return {
    ...doc,
    parts: nextParts,
    taskGroups: nextTaskGroups,
    interactions: nextInteractions,
    optionSets: nextOptionSets,
  };
}
