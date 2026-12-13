import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { IconAward, IconBook, IconGlobe, IconHeadphones, IconLanguage, IconSchool } from '@tabler/icons-react';
import { DEFAULT_MATERIAL_TEST_TYPES } from '../../services/materialCatalog/testTypeConfig.service';
import './TestTypeBlockModule.css';

const MAX_TEST_TYPE_BLOCKS = 4;

const isActiveTeacherType = (testType) =>
  testType?.active !== false && testType?.teacherSelectable !== false;

const hasPinnedPreferences = (pinnedTestTypeIds) =>
  Array.isArray(pinnedTestTypeIds) && pinnedTestTypeIds.length > 0;

export const resolveVisibleTestTypeBlocks = ({
  testTypes = DEFAULT_MATERIAL_TEST_TYPES,
  pinnedTestTypeIds,
  maxBlocks = MAX_TEST_TYPE_BLOCKS,
} = {}) => {
  const activeTypes = (testTypes ?? []).filter(isActiveTeacherType);
  const byId = new Map(activeTypes.map((testType) => [String(testType.testTypeId), testType]));

  if (hasPinnedPreferences(pinnedTestTypeIds)) {
    const seen = new Set();
    return pinnedTestTypeIds
      .flatMap((id) => {
        const key = String(id);
        const testType = byId.get(key);

        if (!testType || seen.has(key)) {
          return [];
        }

        seen.add(key);
        return [testType];
      })
      .slice(0, maxBlocks);
  }

  return [...activeTypes]
    .sort((left, right) => {
      const leftPinnedRank = Number.isFinite(left.defaultPinnedRank)
        ? left.defaultPinnedRank
        : Number.MAX_SAFE_INTEGER;
      const rightPinnedRank = Number.isFinite(right.defaultPinnedRank)
        ? right.defaultPinnedRank
        : Number.MAX_SAFE_INTEGER;

      return (
        leftPinnedRank - rightPinnedRank ||
        left.displayOrder - right.displayOrder ||
        left.label.localeCompare(right.label)
      );
    })
    .slice(0, maxBlocks);
};

const normalizeCountLabel = (count) => {
  if (!Number.isFinite(count)) {
    return null;
  }

  return `${count} ${count === 1 ? 'item' : 'items'}`;
};

const getSummaryForTestType = (summariesByTestTypeId, testTypeId) => {
  if (!summariesByTestTypeId) {
    return null;
  }

  if (summariesByTestTypeId instanceof Map) {
    return summariesByTestTypeId.get(testTypeId) ?? null;
  }

  return summariesByTestTypeId[testTypeId] ?? null;
};

const hardcoverStyles = {
  toefl: ['University', '#687958', '#4e5d40', IconBook],
  toeic: ['Workplace', '#4b717e', '#365560', IconHeadphones],
  ielts: ['Academic', '#537360', '#3c5747', IconGlobe],
  thcs: ['Grades 6–9', '#987258', '#785741', IconSchool],
  thpt: ['Grades 10–12', '#8c5c66', '#6e454e', IconAward],
  cefr: ['Framework', '#6d6684', '#534d69', IconLanguage],
};

function BookFace({ type, count }) {
  const [failedLogo, setFailedLogo] = useState(null);
  const [eyebrow, top, bottom, Crest] = hardcoverStyles[type.testTypeId] ?? [null, '#537360', '#3c5747', IconBook];
  const label = type.shortLabel || type.label;
  return (
    <span className="cf__face" style={{ '--bk-top': top, '--bk-bot': bottom }}>
      <span className="book-cover">
        <span className="book-cover__spine" aria-hidden="true" />
        <span className="book-cover__arc" aria-hidden="true" />
        <span className="book-ribbon" aria-hidden="true">✓</span>
        <span className="book-eyebrow">{eyebrow}</span>
        <span className="book-center">
          <span className="book-crest"><Crest size={13} aria-hidden="true" /></span>
          {type.logoUrl && failedLogo !== type.logoUrl ? (
            <img className="cf__cover-logo" src={type.logoUrl}
              alt={type.logoAlt || type.label} draggable="false"
              onError={() => setFailedLogo(type.logoUrl)} />
          ) : (
            <span className={`book-monogram${label.length > 4 ? ' book-monogram--compact' : ''}`} title={type.label}>{label}</span>
          )}
        </span>
        <span className="book-foot">{count}</span>
      </span>
      <span className="cf__reflection" aria-hidden="true" />
    </span>
  );
}

function useCoverMotion({ types, startingIndex, selectedIndex, viewport, covers }) {
  const count = types.length;
  const motion = useRef({ position: startingIndex, target: startingIndex, velocity: 0, frame: 0 });
  const paint = useCallback(() => {
    const element = viewport.current;
    if (!element) return;
    const width = Number.parseFloat(getComputedStyle(element).getPropertyValue('--cf-w')) || 112;
    const scale = Math.min(1, Math.max(.58, element.clientWidth / 640));
    const { position } = motion.current;
    for (const [index, book] of covers.current.entries()) {
      const distance = index - position;
      const magnitude = Math.abs(distance);
      const inward = Math.min(magnitude, 1);
      const direction = Math.sign(distance);
      const x = direction * width * scale * (inward * .94 + Math.max(magnitude - 1, 0) * .60);
      const depth = -inward * width * .70 * scale;
      const size = 1 - inward * .09 - Math.min(Math.max(magnitude - 1, 0), 4) * .032;
      book.style.transform = `translate3d(${x.toFixed(2)}px,0,${depth.toFixed(2)}px) rotateY(${-direction * inward * 40}deg) scale(${size})`;
      book.style.zIndex = String(100 - Math.round(magnitude * 10));
      book.style.setProperty('--cf-t', String(inward));
      book.dataset.side = direction < 0 ? 'left' : 'right';
    }
  }, [covers, viewport]);

  const stop = useCallback(() => {
    cancelAnimationFrame(motion.current.frame);
    motion.current.frame = 0;
  }, []);

  const center = useCallback((index) => {
    if (count === 0) return;
    const state = motion.current;
    state.target = Math.max(0, Math.min(count - 1, index));
    if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      stop();
      state.position = state.target;
      state.velocity = 0;
      paint();
      return;
    }
    if (state.frame) return;
    let previous = performance.now();
    const stiffness = 190;
    const damping = 2 * Math.sqrt(stiffness) * .92;
    const step = (now) => {
      const seconds = Math.min(now - previous, 32) / 1000;
      previous = now;
      state.velocity += (stiffness * (state.target - state.position) - damping * state.velocity) * seconds;
      state.position += state.velocity * seconds;
      if (Math.abs(state.target - state.position) < .0008 && Math.abs(state.velocity) < .002) {
        state.frame = 0;
        state.position = state.target;
        state.velocity = 0;
      } else {
        state.frame = requestAnimationFrame(step);
      }
      paint();
    };
    state.frame = requestAnimationFrame(step);
  }, [count, paint, stop]);

  useLayoutEffect(() => {
    const element = viewport.current;
    if (!element) return undefined;
    if (motion.current.position >= count || motion.current.target >= count) {
      stop();
      Object.assign(motion.current, { position: startingIndex, target: startingIndex, velocity: 0 });
    }
    paint();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(paint);
    observer?.observe(element);
    return () => observer?.disconnect();
  }, [count, paint, startingIndex, stop, types, viewport]);

  useEffect(() => {
    if (selectedIndex >= 0) center(selectedIndex);
  }, [center, selectedIndex]);
  useEffect(() => stop, [stop]);

  const scrub = useCallback((position) => {
    stop();
    motion.current.position = Math.min(Math.max(position, 0), count - 1);
    motion.current.velocity = 0;
    paint();
  }, [count, paint, stop]);

  return { center, scrub, motion };
}

export default function TestTypeBlockModule({
  testTypes = DEFAULT_MATERIAL_TEST_TYPES,
  pinnedTestTypeIds,
  activeTestTypeId = null,
  onActiveTestTypeChange,
  summariesByTestTypeId,
}) {
  const types = useMemo(() => resolveVisibleTestTypeBlocks({ testTypes, pinnedTestTypeIds }), [testTypes, pinnedTestTypeIds]);
  const viewport = useRef(null);
  const covers = useRef(new Map());
  const drag = useRef(null);
  const suppressClick = useRef(false);
  const activeLabel = testTypes?.find((type) => type.testTypeId === activeTestTypeId)?.label;
  const announcement = activeTestTypeId ? `Filtered by ${activeLabel ?? activeTestTypeId}` : 'Showing all Test Types';
  const selectedIndex = types.findIndex((type) => String(type.testTypeId) === String(activeTestTypeId));
  const balancedIndex = types.length > 2 ? Math.floor((types.length - 1) / 2) : 0;
  const startingIndex = selectedIndex >= 0 ? selectedIndex : balancedIndex;
  const { center, scrub, motion } = useCoverMotion({ types, startingIndex, selectedIndex, viewport, covers });

  useEffect(() => {
    const node = viewport.current;
    if (!node) return undefined;
    let timer;
    const onWheel = (event) => {
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.shiftKey ? event.deltaY : 0;
      if (!delta || event.ctrlKey) return;
      event.preventDefault();
      scrub(motion.current.position + delta / 130);
      clearTimeout(timer);
      timer = setTimeout(() => center(Math.round(motion.current.position)), 110);
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      clearTimeout(timer);
      node.removeEventListener('wheel', onWheel);
    };
  }, [center, motion, scrub]);

  if (!types.length) return null;

  const activate = (index) => {
    const type = types[index];
    const clear = selectedIndex === index;
    center(index);
    onActiveTestTypeChange?.(clear ? null : String(type.testTypeId));
  };

  const endDrag = (event) => {
    if (drag.current?.id !== event.pointerId) return;
    if (drag.current.moved) {
      suppressClick.current = true;
      center(Math.round(motion.current.position));
    }
    drag.current = null;
    delete viewport.current.dataset.dragging;
  };

  return (
    <section className="book-shelf-section" aria-label="Test Type filters">
      <div className="cf">
        <div className="cf__viewport" ref={viewport}
          onPointerDown={(event) => {
            if (event.button !== 0 || !event.isPrimary) return;
            suppressClick.current = false;
            drag.current = { id: event.pointerId, x: event.clientX, start: motion.current.position, moved: false };
          }}
          onPointerMove={(event) => {
            const gesture = drag.current;
            if (!gesture || gesture.id !== event.pointerId) return;
            const distance = event.clientX - gesture.x;
            if (!gesture.moved && Math.abs(distance) < 12) return;
            if (!gesture.moved) {
              gesture.moved = true;
              event.currentTarget.setPointerCapture(event.pointerId);
              event.currentTarget.dataset.dragging = 'true';
            }
            scrub(gesture.start - distance / 92);
          }}
          onPointerUp={endDrag} onPointerCancel={endDrag}
          onPointerLeave={() => { if (!drag.current?.moved) drag.current = null; }}>
          <div className="cf__stage">
            {types.map((type, index) => {
              const id = String(type.testTypeId);
              const summary = getSummaryForTestType(summariesByTestTypeId, id);
              const count = normalizeCountLabel(summary?.materialCount);
              return <button key={id} type="button"
                className="cf__item" data-test-type-id={id}
                ref={(node) => { if (node) covers.current.set(index, node); else covers.current.delete(index); }}
                aria-label={`Filter materials by ${type.label}`} aria-pressed={selectedIndex === index}
                onFocus={(event) => {
                  if (event.currentTarget.matches(':focus-visible')) center(index);
                }}
                onClick={(event) => { if (!suppressClick.current || event.detail === 0) activate(index); }}
                onKeyDown={(event) => {
                  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                  event.preventDefault();
                  const step = event.key === 'ArrowLeft' ? -1 : 1;
                  const next = (index + step + types.length) % types.length;
                  covers.current.get(next)?.focus({ preventScroll: true });
                }}>
                <span className="cf__lift">
                  <BookFace type={type} count={count || summary?.skillLabel} />
                  <span className="cf__ground" aria-hidden="true" />
                </span>
              </button>;
            })}
          </div>
        </div>
      </div>
      <span className="cf__live" role="status">{announcement}</span>
    </section>
  );
}
