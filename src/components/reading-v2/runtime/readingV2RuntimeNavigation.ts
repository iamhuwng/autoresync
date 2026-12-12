export const QUESTION_FOCUS_TOP_OFFSET_PX = 72;
export const QUESTION_FOCUS_BOTTOM_MARGIN_PX = 24;
export const QUESTION_FOCUS_CLASS = 'reading-v2-runtime__question-anchor--focused';
export const QUESTION_FOCUS_RUNWAY_PROPERTY = '--reading-v2-runtime-focus-runway';

export const scrollRuntimePanelToTop = (element: HTMLElement | null): void => {
  if (!element) {
    return;
  }

  element.style.removeProperty(QUESTION_FOCUS_RUNWAY_PROPERTY);
  element.querySelectorAll(`.${QUESTION_FOCUS_CLASS}`).forEach((focusedElement) => {
    focusedElement.classList.remove(QUESTION_FOCUS_CLASS);
  });

  element.scrollTop = 0;
  if (typeof element.scrollTo === 'function') {
    try {
      element.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    } catch {
      element.scrollTo(0, 0);
    }
  }
};

export const scrollElementTo = (element: HTMLElement, top: number, left = element.scrollLeft): void => {
  element.scrollTop = top;
  element.scrollLeft = left;

  if (typeof element.scrollTo === 'function') {
    try {
      element.scrollTo({ top, left, behavior: 'auto' });
    } catch {
      element.scrollTo(left, top);
    }
  }
};

export const focusRuntimeQuestionAnchor = (questionElement: HTMLElement): void => {
  questionElement.classList.remove(QUESTION_FOCUS_CLASS);
  void questionElement.offsetWidth;
  questionElement.classList.add(QUESTION_FOCUS_CLASS);

  if (!questionElement.hasAttribute('tabindex')) {
    questionElement.tabIndex = -1;
  }

  try {
    questionElement.focus({ preventScroll: true });
  } catch {
    questionElement.focus();
  }
};

export const scrollNestedContainersToRevealQuestion = (
  panel: HTMLElement,
  questionElement: HTMLElement,
): void => {
  let container = questionElement.parentElement;

  while (container && container !== panel) {
    const scrollableElement = container;
    const isStickyMatrixRow = questionElement.tagName === 'TR'
      && scrollableElement.classList.contains('reading-v2-runtime__matrix-wrap');
    if (!isStickyMatrixRow && scrollableElement.scrollWidth > scrollableElement.clientWidth) {
      const containerRect = scrollableElement.getBoundingClientRect();
      const questionRect = questionElement.getBoundingClientRect();
      const leftBoundary = containerRect.left + 16;
      const rightBoundary = containerRect.right - 16;
      let nextScrollLeft = scrollableElement.scrollLeft;

      if (questionRect.left < leftBoundary) {
        nextScrollLeft -= leftBoundary - questionRect.left;
      } else if (questionRect.right > rightBoundary) {
        nextScrollLeft += questionRect.right - rightBoundary;
      }

      const maxScrollLeft = Math.max(0, scrollableElement.scrollWidth - scrollableElement.clientWidth);
      const clampedScrollLeft = Math.min(Math.max(0, nextScrollLeft), maxScrollLeft);
      if (clampedScrollLeft !== scrollableElement.scrollLeft) {
        scrollElementTo(scrollableElement, scrollableElement.scrollTop, clampedScrollLeft);
      }
    }

    container = container.parentElement;
  }
};

export const scrollRuntimeQuestionToFocusSlot = (
  panel: HTMLElement | null,
  questionElement: HTMLElement | undefined,
): void => {
  if (!panel || !questionElement) {
    return;
  }

  panel.querySelectorAll(`.${QUESTION_FOCUS_CLASS}`).forEach((element) => {
    element.classList.remove(QUESTION_FOCUS_CLASS);
  });
  focusRuntimeQuestionAnchor(questionElement);

  const focusRunway = Math.max(
    0,
    panel.clientHeight - QUESTION_FOCUS_TOP_OFFSET_PX - questionElement.offsetHeight - QUESTION_FOCUS_BOTTOM_MARGIN_PX,
  );
  panel.style.setProperty(QUESTION_FOCUS_RUNWAY_PROPERTY, `${Math.round(focusRunway)}px`);
  const panelRect = panel.getBoundingClientRect();
  const questionRect = questionElement.getBoundingClientRect();
  const maxScrollTop = Math.max(0, panel.scrollHeight - panel.clientHeight);
  const nextScrollTop = Math.min(
    Math.max(
      0,
      panel.scrollTop + questionRect.top - panelRect.top - QUESTION_FOCUS_TOP_OFFSET_PX,
    ),
    maxScrollTop,
  );

  scrollElementTo(panel, nextScrollTop, 0);
  scrollNestedContainersToRevealQuestion(panel, questionElement);
};
