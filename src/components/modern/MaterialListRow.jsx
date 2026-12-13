import React from 'react';
import {
  AlertTriangleIcon,
  BookIcon,
  CloneIcon,
  DeleteIcon,
  EditIcon,
  FileIcon,
  HeadphonesIcon,
  PlayIcon,
  SchoolIcon,
  SwapIcon,
  UseAsIsIcon,
  ViewIcon,
} from './icons.jsx';
import TeacherLobbyAssignmentAction from './TeacherLobbyAssignmentAction';
import './MaterialListRow.css';

const ICONS = {
  archive: DeleteIcon,
  'assign-homework': CloneIcon,
  'change-mode': SwapIcon,
  'fix-broken-refs': AlertTriangleIcon,
  edit: EditIcon,
  delete: DeleteIcon,
  play: PlayIcon,
  view: ViewIcon,
  clone: CloneIcon,
  'use-as-is': UseAsIsIcon,
  restore: UseAsIsIcon,
};

const ROW_ICONS = {
  book: BookIcon,
  school: SchoolIcon,
  reading: FileIcon,
  listening: HeadphonesIcon,
  writing: EditIcon,
  draft: EditIcon,
  incomplete: AlertTriangleIcon,
  test: FileIcon,
};

const isInteractiveTarget = (target) => Boolean(target?.closest?.(
  'button, a, input, select, textarea, [role="button"], [data-row-action]',
));

const getSortedActions = (actions = []) =>
  [...actions].sort((left, right) => {
    const leftSlot = left.slot ?? Number.MAX_SAFE_INTEGER;
    const rightSlot = right.slot ?? Number.MAX_SAFE_INTEGER;
    return leftSlot - rightSlot;
  });

const reportActionError = (item, error) => {
  if (typeof item.onError === 'function') {
    item.onError(error, item);
    return;
  }
  console.error('Material row action failed:', error);
};

const runAction = (item, event) => {
  if (item.disabled) {
    return;
  }
  try {
    const result = item.onSelect?.(event);
    if (result && typeof result.then === 'function') {
      Promise.resolve(result).catch((error) => reportActionError(item, error));
    }
  } catch (error) {
    reportActionError(item, error);
  }
};

const MaterialListRow = ({ row, actionLayout = 'inline' }) => {
  const RowIcon = ROW_ICONS[row.iconKind] || FileIcon;
  const canSelect = Boolean(row.selection && !row.selection.disabled);
  const isSelected = Boolean(row.selection?.checked);
  const Title = canSelect ? 'button' : 'div';
  const fullTitle = row.titleTooltip || row.title;
  const actions = getSortedActions(row.actions);
  const ledger = actionLayout === 'ledger';
  const familyBadge = ['kind', 'engine', 'type']
    .find((key) => row.badges.some((badge) => badge.key === key));

  const toggleSelection = () => {
    if (canSelect) {
      row.selection?.onChange?.();
    }
  };

  const handleRowClick = (event) => {
    if (!canSelect || isInteractiveTarget(event.target)) {
      return;
    }
    toggleSelection();
  };

  const renderActionButton = (item, placement, beforeInvoke) => {
    const invoke = (event) => {
      beforeInvoke?.();
      runAction(item, event);
    };
    const ActionIcon = ICONS[item.iconKind];
    const button = item.key === 'assign-homework' ? (
      <TeacherLobbyAssignmentAction action={item} placement={placement} onInvoke={invoke} />
    ) : (
      <button
        type="button"
        data-row-action="true"
        data-action-placement={placement}
        className={`material-list-row__action material-list-row__action--${item.variant || 'secondary'}`}
        aria-label={item.label}
        disabled={item.disabled}
        title={item.disabled ? item.disabledReason : item.label}
        onClick={invoke}
      >
        {ActionIcon && <ActionIcon size={14} />}
        <span className="material-list-row__action-label">{item.label}</span>
      </button>
    );
    return (
      <React.Fragment key={item.key}>
        {button}
        {placement === 'overflow' && item.disabled && item.disabledReason && (
          <span className="material-list-row__disabled-reason">{item.disabledReason}</span>
        )}
      </React.Fragment>
    );
  };

  return (
    <div
      className={[
        'material-list-row',
        ledger ? 'material-list-row--ledger' : '',
        `material-list-row--${row.accentKind || 'lavender'}`,
        row.selection ? 'material-list-row--selectable' : '',
        isSelected ? 'is-selected' : '',
      ].filter(Boolean).join(' ')}
      data-testid={`material-list-row-${row.id}`}
      role="group"
      onClick={handleRowClick}
    >
      <div className="material-list-row__accent" aria-hidden="true" />
      <div className="material-list-row__icon-tile" aria-hidden="true">
        <RowIcon className="material-list-row__type-icon" size={18} />
        <svg className="material-list-row__check" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 13l4.5 4.5L19 7.5" />
        </svg>
      </div>

      <div className="material-list-row__material">
        <Title className="material-list-row__title" title={fullTitle} {...(canSelect && {
          type: 'button',
          'aria-label': `Select ${fullTitle}`,
          'aria-pressed': isSelected,
          onClick: toggleSelection,
        })}>
          {row.title}
        </Title>
        <div className="material-list-row__badges" aria-label={`${row.title} metadata`}>
          {ledger && !familyBadge && row.statusKind === 'reading-passage' && (
            <span className="material-list-row__badge" data-material-family="">Reading Passage</span>
          )}
          {row.badges.map((badge) => (
            <span key={badge.key} data-badge-key={badge.key} data-material-family={badge.key === familyBadge ? '' : undefined}
              className={`material-list-row__badge material-list-row__badge--${badge.tone || 'neutral'}`}>
              {badge.label}
            </span>
          ))}
        </div>
      </div>

      <div className="material-list-row__metric material-list-row__metric--items">
        <FileIcon size={16} />
        <span>{row.itemLabel}</span>
      </div>
      <div className="material-list-row__updated">
        <span title={row.updatedLabel}>{row.updatedLabel}</span>
      </div>
      <div className="material-list-row__actions" aria-label={`${row.title} actions`}>
        {ledger
          ? actions.map((item, index) => renderActionButton(item, `slot-${index + 1}`))
          : actions.map((item) => renderActionButton(item))}
      </div>
    </div>
  );
};

export default React.memo(MaterialListRow);
