/**
 * Modern `<dialog>` top-layer exit animation & light-dismiss helpers.
 *
 * Implements the progressive-enhancement fallbacks recommended for native `<dialog>`:
 * 1. Runtime discrete `display` transition probe (guards against Firefox 129+
 *    parsing `transition-behavior: allow-discrete` without transitioning `display`)
 *    paired with `CSS.supports('overlay', 'auto')` and a `data-closing` exit fallback.
 * 2. Pointerdown + pointerup outside-rect light-dismiss fallback when
 *    `HTMLDialogElement.prototype.closedBy` is unsupported (Safari).
 */

let supportsDisplayTransitionCache: boolean | undefined;

export function canTransitionDisplay(): boolean {
    if (supportsDisplayTransitionCache !== undefined) return supportsDisplayTransitionCache;
    if (
        typeof window === 'undefined' ||
        typeof document === 'undefined' ||
        !window.CSS?.supports?.('transition-behavior', 'allow-discrete') ||
        !document.body
    ) {
        return false;
    }

    const probe = document.createElement('div');
    probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
    document.body.appendChild(probe);
    window.getComputedStyle(probe).display;
    probe.style.display = 'none';
    supportsDisplayTransitionCache = window.getComputedStyle(probe).display === 'block';
    probe.remove();
    return supportsDisplayTransitionCache;
}

export function supportsTopLayerExit(): boolean {
    return typeof window !== 'undefined' && Boolean(window.CSS?.supports?.('overlay', 'auto')) && canTransitionDisplay();
}

export function closeDialogWithTransition(dialog: HTMLDialogElement | null): void {
    if (!dialog || !dialog.open) return;

    if (supportsTopLayerExit() || typeof dialog.getAnimations !== 'function') {
        dialog.removeAttribute('data-closing');
        dialog.close();
        return;
    }

    if (dialog.hasAttribute('data-closing')) return;
    dialog.setAttribute('data-closing', '');
    const animations = dialog.getAnimations({ subtree: true });
    if (animations.length === 0) {
        dialog.removeAttribute('data-closing');
        dialog.close();
        return;
    }

    void Promise.race([
        Promise.allSettled(animations.map((animation) => animation.finished)),
        new Promise<void>((resolve) => setTimeout(resolve, 350)),
    ]).then(() => {
        if (!dialog.hasAttribute('data-closing')) return;
        dialog.removeAttribute('data-closing');
        if (dialog.open) {
            dialog.close();
        }
    });
}

export function isPointerOutsideDialog(event: PointerEvent, dialog: HTMLDialogElement): boolean {
    const rect = dialog.getBoundingClientRect();
    return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
    );
}

export function supportsDialogClosedBy(): boolean {
    return typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype;
}

export function isImeComposingKeyEvent(event: { isComposing?: boolean; keyCode?: number; nativeEvent?: { isComposing?: boolean; keyCode?: number } }): boolean {
    return Boolean(
        event.isComposing ||
        event.nativeEvent?.isComposing ||
        event.keyCode === 229 ||
        event.nativeEvent?.keyCode === 229,
    );
}
