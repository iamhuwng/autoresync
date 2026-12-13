import React, { useLayoutEffect, useRef, useState } from 'react';
import { getTeacherMaterialsCapabilities } from '../../config/readingV2FeatureFlags';
import './ContentTabs.css';

const tabs = [
  { id: 'my', label: 'My Content' },
  { id: 'public', label: 'Public Library' },
  { id: 'drafts', label: 'Drafts' },
  { id: 'reading-passage', label: 'Reading Passage', capability: 'canUseReadingPassageLibrary' },
  { id: 'listening-part', label: 'Listening Parts', capability: 'canUseListeningParts' },
  { id: 'book', label: 'Book', capability: 'canUseMaterialBooks' },
];

export const getMaterialsTabId = (id) => id === 'listening-part' ? 'listening-parts-tab' : `material-tab-${id}`;
export const getMaterialsPanelId = (id) => id === 'listening-part' ? 'listening-parts-panel' : `material-panel-${id}`;

function FolderFace({ active }) {
  const shape = useRef(null);
  const [size, setSize] = useState(null);
  useLayoutEffect(() => {
    const element = shape.current;
    if (!element) return undefined;
    const measure = () => {
      // `getBoundingClientRect()` reports post-zoom pixels. The SVG path and
      // clip-path use CSS layout pixels, so use the element's layout box here
      // or the folder shape develops a gap at the workspace's 75% zoom.
      const { width: measuredWidth, height: measuredHeight } = element.getBoundingClientRect();
      const width = element.offsetWidth || measuredWidth;
      const height = element.offsetHeight || measuredHeight;
      if (!width || !height) return;
      const w = Math.round(width);
      const h = Math.round(height);
      setSize((current) => current?.w === w && current?.h === h ? current : { w, h });
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [active]);
  const { w = 0, h = 0 } = size ?? {};
  const shoulder = w - 22;
  const curve = `C ${shoulder + 9} .5 ${shoulder + 11} ${h * .45} ${shoulder + 15} ${h * .72} C ${shoulder + 17.5} ${h - 1} ${w - 3} ${h - .5} ${w} ${h - .5}`;
  const face = `M 0 ${h} L 0 7 Q 0 .5 7 .5 L ${shoulder} .5 ${curve} L ${w} ${h} Z`;
  return (
    <span className="s-tab__shape" ref={shape} aria-hidden="true">
      <span className="s-tab__glass" style={size ? { clipPath: `path('${face}')` } : undefined} />
      {size && (
        <svg className="s-tab__svg" viewBox={`0 0 ${w} ${h}`}>
          <path d={`M 1.5 8 Q 1.5 1.7 7 1.7 L ${shoulder} 1.7 C ${shoulder + 8} 1.7 ${shoulder + 10.5} ${h * .42} ${shoulder + 14} ${h * .68}`} fill="none" stroke={active ? 'rgba(255,255,255,.98)' : 'rgba(255,255,255,.82)'} strokeWidth="1.2" />
          <path d={`M .5 ${h} L .5 7 Q .5 .5 7 .5 L ${shoulder} .5 ${curve}`} fill="none" stroke="rgba(30,42,36,.14)" />
        </svg>
      )}
    </span>
  );
}

function FolderTab({ tab, index, active, count, onTabChange }) {
  return (
    <button type="button" role="tab"
      id={getMaterialsTabId(tab.id)} aria-controls={active ? getMaterialsPanelId(tab.id) : undefined}
      aria-selected={active} tabIndex={active ? 0 : -1} onClick={() => onTabChange(tab.id)}
      data-idx={index} style={{ '--z': count + 2 - index }}
      className={`content-tab-button s-tab${active ? ' content-tab-button--active' : ''}`}>
      <FolderFace active={active} />
      <span className="s-tab__label-wrap"><span className="s-tab__text">{tab.label}</span></span>
    </button>
  );
}

const ContentTabs = ({ activeTab, onTabChange, capabilities = getTeacherMaterialsCapabilities() }) => {
  const visibleTabs = tabs.filter((tab) => !tab.capability || capabilities?.[tab.capability] || (tab.id === 'listening-part' && capabilities?.canUseListeningParts === undefined));

  return (
    <div className="folder-rail-wrap">
      <nav className="content-tabs folder-rail" role="tablist" aria-label="Material content filters"
        onKeyDown={(event) => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
          const length = visibleTabs.length;
          const index = visibleTabs.findIndex((tab) => tab.id === activeTab);
          const step = event.key === 'ArrowLeft' ? -1 : 1;
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? length - 1 : (index + step + length) % length;
          const nextTab = visibleTabs[next];
          event.preventDefault();
          onTabChange(nextTab.id);
          const button = event.currentTarget.querySelector(`#${getMaterialsTabId(nextTab.id)}`);
          button?.focus({ preventScroll: true });
          button?.scrollIntoView?.({ block: 'nearest', inline: 'nearest', container: 'nearest' });
        }}>
        {visibleTabs.map((tab, index) => (
          <FolderTab key={tab.id} tab={tab} index={index} count={visibleTabs.length}
            active={activeTab === tab.id} onTabChange={onTabChange} />
        ))}
      </nav>
    </div>
  );
};

export default ContentTabs;
