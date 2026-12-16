import { useRef, useState } from 'react';
import {
  getDefaultHomeworkTemplate,
  renderNotificationTemplate,
  type ResolvedNotificationPlan,
  type TemplateScope,
} from '@/services/externalNotifications';
import { FEATURE_IDS } from '@/config/featureRegistry';
import { useFeatureTracking } from '@/hooks/useFeatureTracking';
import {
  buildAudienceSignature,
  buildTemplateValuesForPlan,
  getTemplateScopeForAudience,
} from './externalNotificationUiHelpers';
import { ZaloRichTextEditor } from './ZaloRichTextEditor';
import { ZaloRichTextPreview } from './ZaloRichTextPreview';
import { ZaloStudioPopover, type StudioCloseReason } from './ZaloStudioPopover';

export interface ExternalNotificationPreviewProps {
  readonly plan: ResolvedNotificationPlan;
  readonly homeworkTitle: string;
  readonly customTemplate?: string;
  readonly onCustomTemplateChange: (value: string | undefined) => void;
  readonly onTemplateEdited?: () => void;
  readonly changeSummary?: string;
}

type StudioTab = 'preview' | 'edit';
type PreviewDestination = 'group' | 'individual';

function formatRecipientLabel(
  plan: ResolvedNotificationPlan,
  destination: PreviewDestination,
): { readonly primary: string; readonly channel: string } {
  if (destination === 'individual') {
    const count =
      plan.audience.kind === 'class'
        ? plan.audience.studentIds.length
        : plan.audience.kind === 'saved_group'
          ? plan.audience.selectedStudentIds.length
          : plan.audience.studentIds.length;
    return {
      primary: count > 0 ? `${count} student${count === 1 ? '' : 's'}` : 'Selected students',
      channel: 'Private Zalo',
    };
  }
  if (plan.audience.kind === 'class') {
    return {
      primary: plan.audience.className || plan.audience.classId,
      channel: 'Zalo group',
    };
  }
  if (plan.audience.kind === 'saved_group') {
    return {
      primary: plan.audience.groupName || plan.audience.groupId,
      channel: 'Saved group',
    };
  }
  return { primary: 'Students', channel: 'Private Zalo' };
}

export function ExternalNotificationPreview({
  plan,
  homeworkTitle,
  customTemplate,
  onCustomTemplateChange,
  onTemplateEdited,
  changeSummary,
}: ExternalNotificationPreviewProps) {
  const { trackAction } = useFeatureTracking(FEATURE_IDS.homework, { trackPageView: false });
  const [studio, setStudio] = useState<{ open: boolean; tab: StudioTab }>({ open: false, tab: 'preview' });
  const [previewDest, setPreviewDest] = useState<PreviewDestination>('group');
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const previewBtnRef = useRef<HTMLButtonElement | null>(null);
  const editBtnRef = useRef<HTMLButtonElement | null>(null);
  const lastTriggerRef = useRef<HTMLButtonElement | null>(null);

  const { open: isOpen, tab: openTab } = studio;
  const mode = plan.effectiveDeliveryMode;
  const scopeKey = `${mode}:${buildAudienceSignature(plan.audience)}`;
  const [draft, setDraft] = useState({ scopeKey, hasDraft: false, value: '' });
  const hasDraft = draft.scopeKey === scopeKey && draft.hasDraft;
  if (draft.scopeKey !== scopeKey) setDraft({ scopeKey, hasDraft: false, value: '' });

  const effectiveDest: PreviewDestination =
    mode === 'individual' ? 'individual' : mode === 'group' ? 'group' : previewDest;

  const groupScope: TemplateScope = getTemplateScopeForAudience(plan.audience, 'group');
  const primaryScope: TemplateScope = getTemplateScopeForAudience(plan.audience, mode);
  const activeScope: TemplateScope =
    openTab === 'preview'
      ? effectiveDest === 'individual'
        ? 'individual'
        : groupScope
      : primaryScope;

  const values = buildTemplateValuesForPlan({
    homeworkTitle,
    audience: plan.audience,
    effectiveDeadlineAt: plan.effectiveDeadlineAt,
    changeSummary,
  });

  const renderForScope = (scope: TemplateScope, markup: string | undefined) => renderNotificationTemplate({
    eventKind: plan.eventKind === 'homework_updated' ? 'homework_updated' : 'homework_assigned',
    scope,
    customTemplate: markup,
    values,
    includesGroupDestination: scope !== 'individual',
  });
  const renderForDelivery = (markup: string | undefined) => {
    const active = renderForScope(activeScope, markup);
    if (mode !== 'both') return active;

    const other = renderForScope(activeScope === 'individual' ? groupScope : 'individual', markup);
    return {
      ...active,
      isValid: active.isValid && other.isValid,
      errors: [...new Set([...active.errors, ...other.errors])],
    };
  };

  const defaultTemplate = getDefaultHomeworkTemplate(plan.eventKind === 'homework_updated' ? 'homework_updated' : 'homework_assigned', primaryScope);
  const markup = hasDraft ? draft.value : customTemplate;
  const rendered = renderForDelivery(markup);
  const isCustomized = markup !== undefined;
  const recipient = formatRecipientLabel(plan, effectiveDest);
  const groupRecipient = formatRecipientLabel(plan, 'group');
  const individualRecipient = formatRecipientLabel(plan, 'individual');

  const openOrToggle = (target: StudioTab) => {
    lastTriggerRef.current = target === 'preview' ? previewBtnRef.current : editBtnRef.current;
    const open = !isOpen || openTab !== target;
    setStudio({ open, tab: target });
    if (target === 'edit' || (isOpen && openTab === 'edit')) {
      trackAction('externalNotificationTemplateEditorToggled', { open: open && target === 'edit' });
    }
  };

  const switchTab = (next: StudioTab) => {
    if (next === openTab) return;
    setStudio({ open: true, tab: next });
    if (next === 'edit' || openTab === 'edit') {
      trackAction('externalNotificationTemplateEditorToggled', { open: next === 'edit' });
    }
  };

  const closePopover = (reason: StudioCloseReason) => {
    if (openTab === 'edit') {
      trackAction('externalNotificationTemplateEditorToggled', { open: false });
    }
    if (reason === 'escape' || reason === 'explicit') {
      lastTriggerRef.current?.focus({ preventScroll: true });
    }
    setStudio({ open: false, tab: openTab });
  };

  const handleEdit = (nextMarkup: string) => {
    if (renderForDelivery(nextMarkup).isValid) {
      setDraft({ scopeKey, hasDraft: false, value: '' });
      onCustomTemplateChange(nextMarkup);
    } else {
      setDraft({ scopeKey, hasDraft: true, value: nextMarkup });
    }
    onTemplateEdited?.();
  };

  const handleReset = () => {
    setDraft({ scopeKey, hasDraft: false, value: '' });
    onCustomTemplateChange(undefined);
    onTemplateEdited?.();
  };

  return (
    <div
      ref={anchorRef}
      className="ext-notif-msg-triggers"
      data-testid="external-notification-preview"
    >
      <button
        ref={previewBtnRef}
        type="button"
        className={`ext-notif-msg-btn${isOpen && openTab === 'preview' ? ' is-active' : ''}`}
        aria-expanded={isOpen && openTab === 'preview'}
        onClick={() => openOrToggle('preview')}
      >
        Preview message
      </button>

      <button
        ref={editBtnRef}
        type="button"
        className={`ext-notif-msg-btn${isOpen && openTab === 'edit' ? ' is-active' : ''}${!rendered.isValid ? ' has-error' : ''}`}
        aria-expanded={isOpen && openTab === 'edit'}
        title={!rendered.isValid ? rendered.errors[0] : undefined}
        onClick={() => openOrToggle('edit')}
      >
        {!rendered.isValid ? (
          <span className="ext-notif-msg-btn__dot ext-notif-msg-btn__dot--error" aria-hidden="true" />
        ) : isCustomized ? (
          <span className="ext-notif-msg-btn__dot" aria-hidden="true" />
        ) : null}
        <span>Edit message</span>
      </button>

      <ZaloStudioPopover
        open={isOpen}
        onClose={closePopover}
        anchorRef={anchorRef}
        ariaLabel={openTab === 'edit' ? 'Edit Zalo message' : 'Zalo message preview'}
        side="top"
        align="end"
        offset={8}
        className={openTab === 'edit' ? 'zalo-studio-popover--edit' : undefined}
      >
        <div className="zalo-pop__chrome">
          <div className="zalo-pop__seg" role="tablist" aria-label="Message studio view">
            <button
              type="button"
              role="tab"
              aria-selected={openTab === 'preview'}
              className={openTab === 'preview' ? 'is-on' : undefined}
              onClick={() => switchTab('preview')}
            >
              Preview
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={openTab === 'edit'}
              className={openTab === 'edit' ? 'is-on' : undefined}
              onClick={() => switchTab('edit')}
            >
              Edit message
            </button>
          </div>

          <div className="zalo-pop__chrome-right">
            {openTab === 'preview' && mode === 'both' ? (
              <div className="zalo-pop__dest" role="group" aria-label="Preview destination">
                <button
                  type="button"
                  className={effectiveDest === 'group' ? 'is-on' : undefined}
                  aria-pressed={effectiveDest === 'group'}
                  onClick={() => setPreviewDest('group')}
                >
                  Group
                </button>
                <button
                  type="button"
                  className={effectiveDest === 'individual' ? 'is-on' : undefined}
                  aria-pressed={effectiveDest === 'individual'}
                  onClick={() => setPreviewDest('individual')}
                >
                  Individual
                </button>
              </div>
            ) : openTab === 'edit' ? (
              <span className="zalo-pop__hint">Zalo styles</span>
            ) : null}

            <button
              type="button"
              className="zalo-pop__close"
              aria-label="Close message popover"
              onClick={() => closePopover('explicit')}
            >
              ✕
            </button>
          </div>
        </div>

        <div className="zalo-pop__to">
          {openTab === 'edit' && mode === 'both' ? (
            <span>
              To: <strong>{groupRecipient.primary}</strong> ({groupRecipient.channel}) +{' '}
              <strong>{individualRecipient.primary}</strong> ({individualRecipient.channel})
            </span>
          ) : (
            <span>
              To: <strong>{recipient.primary}</strong> ({recipient.channel})
            </span>
          )}
          <span className={`zalo-pop__count${!rendered.isValid ? ' is-error' : ''}`}>
            {rendered.length} / {rendered.maxLength}
          </span>
        </div>

        <div className="zalo-pop__body">
          {openTab === 'preview' ? (
            <div className="zalo-pop__preview-stage">
              <ZaloRichTextPreview richMarkup={rendered.richMarkup} />
            </div>
          ) : null}
          <div className="zalo-pop__tab-panel" hidden={openTab !== 'edit'}>
            <ZaloRichTextEditor
              value={markup ?? defaultTemplate}
              isCustomized={isCustomized}
              hideResetButton
              onChange={handleEdit}
              onReset={handleReset}
            />
          </div>

          {!rendered.isValid ? (
            <div role="alert" className="ext-notif-notice ext-notif-notice--error zalo-pop__alert">
              {rendered.errors.map((error) => (
                <div key={error}>{error}</div>
              ))}
            </div>
          ) : null}
        </div>

        <div className="zalo-pop__foot">
          {openTab === 'preview' ? (
            <>
              {rendered.groupVisibilityNotice ? (
                <span className="zalo-pop__vis" role="note" data-testid="group-visibility-notice">
                  {rendered.groupVisibilityNotice}
                </span>
              ) : (
                <span className="zalo-pop__vis">Sent privately to each linked student.</span>
              )}
              <button type="button" className="zalo-pop__done" onClick={() => closePopover('explicit')}>
                Close
              </button>
            </>
          ) : (
            <>
              <div>
                {isCustomized ? (
                  <button
                    type="button"
                    className="hw-sd-muted-action"
                    onClick={handleReset}
                  >
                    Reset default
                  </button>
                ) : (
                  <span className="zalo-pop__vis">
                    {mode === 'group' || mode === 'both'
                      ? 'Visible to everyone in the Zalo group.'
                      : 'Sent privately to linked students.'}
                  </span>
                )}
              </div>
              <button
                type="button"
                className="zalo-pop__done"
                disabled={!rendered.isValid}
                onClick={() => closePopover('explicit')}
              >
                Apply
              </button>
            </>
          )}
        </div>
      </ZaloStudioPopover>
    </div>
  );
}
