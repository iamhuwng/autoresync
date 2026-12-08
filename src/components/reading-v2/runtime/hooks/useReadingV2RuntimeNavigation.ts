import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type {
  ReadingV2ProjectedInteraction,
  ReadingV2ProjectedTaskGroup,
} from '../../../../services/reading-v2/readingV2Projection.service';
import type {
  ReadingV2ProjectedSection,
  RuntimeNavigationScrollTarget,
} from '../readingV2Runtime.types';
import {
  scrollRuntimePanelToTop,
  scrollRuntimeQuestionToFocusSlot,
} from '../readingV2RuntimeNavigation';

interface UseReadingV2RuntimeNavigationOptions {
  readonly isMobile: boolean;
  readonly isQuestionSheetOpen: boolean;
  readonly setIsQuestionSheetOpen: (open: boolean) => void;
  readonly sections: readonly ReadingV2ProjectedSection[];
  readonly taskGroups: readonly ReadingV2ProjectedTaskGroup[];
  readonly allInteractions: readonly ReadingV2ProjectedInteraction[];
  readonly activeSection: ReadingV2ProjectedSection | undefined;
  readonly activeSectionId: string | null;
  readonly activeSectionScrollKey: string;
  readonly activeSectionInteractions: readonly ReadingV2ProjectedInteraction[];
  readonly activeInteractionId: string | null;
  readonly taskGroupsBySection: (section: ReadingV2ProjectedSection) => readonly ReadingV2ProjectedTaskGroup[];
  readonly setActiveSectionId: (id: string | null) => void;
  readonly setActiveTaskGroupId: (id: string | null) => void;
  readonly setActiveInteractionId: (id: string | null) => void;
}

export function useReadingV2RuntimeNavigation({
  isMobile,
  isQuestionSheetOpen,
  setIsQuestionSheetOpen,
  sections,
  taskGroups,
  allInteractions,
  activeSection,
  activeSectionId,
  activeSectionScrollKey,
  activeSectionInteractions,
  activeInteractionId,
  taskGroupsBySection,
  setActiveSectionId,
  setActiveTaskGroupId,
  setActiveInteractionId,
}: UseReadingV2RuntimeNavigationOptions) {
  const [navigationScrollVersion, setNavigationScrollVersion] = useState(0);
  const desktopPassagePanelRef = useRef<HTMLElement | null>(null);
  const desktopQuestionPanelRef = useRef<HTMLElement | null>(null);
  const questionAnchorRefs = useRef(new Map<number, HTMLElement>());
  const pendingNavigationScrollRef = useRef<RuntimeNavigationScrollTarget | null>(null);
  const phonePassageRef = useRef<HTMLDivElement | null>(null);
  const phonePassageScrollTopBySectionRef = useRef<Record<string, number>>({});
  const phoneQuestionSheetRef = useRef<HTMLElement | null>(null);
  const phoneQuestionScrollTopBySectionRef = useRef<Record<string, number>>({});
  const lastPhonePassageRestoreSignatureRef = useRef<string | null>(null);
  const skipPhonePassageRestoreSignatureRef = useRef<string | null>(null);

  const phonePassageRestoreSignature = `${isMobile}:${isQuestionSheetOpen}:${activeSectionScrollKey}`;

  useEffect(() => {
    lastPhonePassageRestoreSignatureRef.current = phonePassageRestoreSignature;
    if (!isMobile || isQuestionSheetOpen || !phonePassageRef.current) {
      return;
    }

    if (skipPhonePassageRestoreSignatureRef.current === phonePassageRestoreSignature) {
      skipPhonePassageRestoreSignatureRef.current = null;
      return;
    }
    skipPhonePassageRestoreSignatureRef.current = null;

    phonePassageRef.current.scrollTop = phonePassageScrollTopBySectionRef.current[activeSectionScrollKey] ?? 0;
  }, [isMobile, isQuestionSheetOpen, activeSectionScrollKey, phonePassageRestoreSignature]);

  useLayoutEffect(() => {
    const pendingTarget = pendingNavigationScrollRef.current;
    if (isMobile) {
      if (pendingTarget?.kind === 'interaction') {
        const questionElement = questionAnchorRefs.current.get(pendingTarget.displayNumber);
        if (questionElement && phonePassageRef.current?.contains(questionElement)) {
          if (!isQuestionSheetOpen) {
            pendingNavigationScrollRef.current = null;
            if (lastPhonePassageRestoreSignatureRef.current !== phonePassageRestoreSignature) {
              skipPhonePassageRestoreSignatureRef.current = phonePassageRestoreSignature;
            }
            scrollRuntimeQuestionToFocusSlot(phonePassageRef.current, questionElement);
            phonePassageScrollTopBySectionRef.current[activeSectionScrollKey] = phonePassageRef.current.scrollTop;
          }
          return;
        }
      }

      const questionSheet = phoneQuestionSheetRef.current;
      if (!isQuestionSheetOpen || !questionSheet) {
        return;
      }

      if (!pendingTarget) {
        questionSheet.scrollTop = phoneQuestionScrollTopBySectionRef.current[activeSectionScrollKey] ?? 0;
        return;
      }

      pendingNavigationScrollRef.current = null;
      if (pendingTarget.kind === 'section') {
        scrollRuntimePanelToTop(questionSheet);
        return;
      }

      scrollRuntimeQuestionToFocusSlot(
        questionSheet,
        questionAnchorRefs.current.get(pendingTarget.displayNumber),
      );
      return;
    }

    if (!pendingTarget) {
      return;
    }

    pendingNavigationScrollRef.current = null;

    if (pendingTarget.kind === 'section') {
      scrollRuntimePanelToTop(desktopQuestionPanelRef.current);
      return;
    }

    const questionElement = questionAnchorRefs.current.get(pendingTarget.displayNumber);
    const inDesktopPassage = Boolean(
      questionElement && desktopPassagePanelRef.current?.contains(questionElement),
    );
    const targetPanel = inDesktopPassage
      ? (desktopPassagePanelRef.current && desktopPassagePanelRef.current.scrollHeight <= desktopPassagePanelRef.current.clientHeight && desktopPassagePanelRef.current.parentElement
        ? desktopPassagePanelRef.current.parentElement
        : desktopPassagePanelRef.current)
      : desktopQuestionPanelRef.current;
    scrollRuntimeQuestionToFocusSlot(targetPanel, questionElement);
  }, [
    activeSectionId,
    activeSectionScrollKey,
    isMobile,
    isQuestionSheetOpen,
    navigationScrollVersion,
  ]);

  const registerQuestionAnchor = (
    interaction: ReadingV2ProjectedInteraction,
    element: HTMLElement | null,
  ) => {
    if (element) {
      questionAnchorRefs.current.set(interaction.displayNumber, element);
      return;
    }

    questionAnchorRefs.current.delete(interaction.displayNumber);
  };

  const queueRuntimeNavigationScroll = (target: RuntimeNavigationScrollTarget) => {
    pendingNavigationScrollRef.current = target;
    setNavigationScrollVersion((current) => current + 1);
  };

  const saveCurrentPhoneQuestionSheetScroll = () => {
    const currentScroll = phoneQuestionSheetRef.current?.scrollTop;
    if (typeof currentScroll === 'number') {
      phoneQuestionScrollTopBySectionRef.current[activeSectionScrollKey] = currentScroll;
    }
    return currentScroll ?? phoneQuestionScrollTopBySectionRef.current[activeSectionScrollKey] ?? 0;
  };

  const saveCurrentPhonePassageScroll = () => {
    const scrollTop = phonePassageRef.current?.scrollTop ?? 0;
    phonePassageScrollTopBySectionRef.current[activeSectionScrollKey] = scrollTop;
    return scrollTop;
  };

  const focusInteraction = (
    interaction: ReadingV2ProjectedInteraction,
    options: { readonly scrollIntoView?: boolean } = {},
  ) => {
    const owningTaskGroup = taskGroups.find((taskGroup) => taskGroup.taskGroupId === interaction.taskGroupId);
    const owningSection = sections.find((section) => section.taskGroupIds.includes(interaction.taskGroupId));
    if (isMobile && activeSection && owningSection?.sectionId !== activeSection.sectionId) {
      if (isQuestionSheetOpen) {
        saveCurrentPhoneQuestionSheetScroll();
      } else {
        saveCurrentPhonePassageScroll();
      }
    }
    if (owningSection) {
      setActiveSectionId(owningSection.sectionId);
    }
    if (owningTaskGroup) {
      setActiveTaskGroupId(owningTaskGroup.taskGroupId);
    }
    setActiveInteractionId(interaction.interactionId);
    if (options.scrollIntoView) {
      queueRuntimeNavigationScroll({ kind: 'interaction', displayNumber: interaction.displayNumber });
    }
  };

  const selectSection = (
    section: ReadingV2ProjectedSection,
    options: { readonly scrollToTop?: boolean } = {},
  ) => {
    const firstTaskGroup = taskGroupsBySection(section)[0];
    const firstInteraction = firstTaskGroup?.interactions[0];
    if (isMobile && activeSection && section.sectionId !== activeSection.sectionId) {
      if (isQuestionSheetOpen) {
        saveCurrentPhoneQuestionSheetScroll();
      } else {
        saveCurrentPhonePassageScroll();
      }
    }
    setActiveSectionId(section.sectionId);
    setActiveTaskGroupId(firstTaskGroup?.taskGroupId ?? null);
    setActiveInteractionId(firstInteraction?.interactionId ?? null);
    if (options.scrollToTop) {
      queueRuntimeNavigationScroll({ kind: 'section' });
    }
  };

  const moveInteraction = (direction: -1 | 1) => {
    const currentIndex = allInteractions.findIndex((interaction) => interaction.interactionId === activeInteractionId);
    const fallbackIndex = Math.max(0, allInteractions.findIndex(
      (interaction) => interaction.interactionId === activeSectionInteractions[0]?.interactionId,
    ));
    const baseIndex = currentIndex >= 0 ? currentIndex : fallbackIndex;
    const nextInteraction = allInteractions[Math.min(Math.max(baseIndex + direction, 0), allInteractions.length - 1)];
    if (nextInteraction) {
      focusInteraction(nextInteraction, { scrollIntoView: true });
      if (isMobile) {
        setIsQuestionSheetOpen(true);
      }
    }
  };

  return {
    desktopPassagePanelRef,
    desktopQuestionPanelRef,
    pendingNavigationScrollRef,
    phonePassageRef,
    phoneQuestionSheetRef,
    registerQuestionAnchor,
    saveCurrentPhoneQuestionSheetScroll,
    saveCurrentPhonePassageScroll,
    focusInteraction,
    selectSection,
    moveInteraction,
  };
}
