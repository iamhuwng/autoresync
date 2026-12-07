export {
  collectGroupTemplates,
  parseTemplateToSegments,
  reconcileTemplateEdit,
  sanitizeTemplatePlainText,
  serializeTemplateDoc,
  type ReconcileTemplateEditOptions,
  type ReconcileTemplateEditResult,
  type TemplateSegment,
} from './reconcileTemplateEdit';

export {
  BlankPillContext,
  BlankPillProvider,
  useBlankPillContext,
  useBlankPillInfo,
  type BlankPillContextValue,
  type BlankPillInfo,
  type BlankPillTone,
} from './BlankPillContext';

export {
  InlineTemplateEditor,
  type InlineTemplateChangeMeta,
  type InlineTemplateEditorHandle,
  type InlineTemplateEditorProps,
} from './InlineTemplateEditor';


export {
  AnswerKeyVariancePanel,
  type AnswerKeyVariancePanelProps,
} from './AnswerKeyVariancePanel';
export {
  BlankKeyPopover,
  splitSynonymInput,
  type BlankKeyPopoverProps,
} from './BlankKeyPopover';

export {
  OptionPickerPopover,
  REUSE_INSTRUCTION_SENTENCE,
  appendReuseInstructionIfMissing,
  removeReuseInstruction,
  type OptionPickerPopoverProps,
} from './OptionPickerPopover';

export {
  OptionBankPanel,
  type OptionBankLabelRemap,
  type OptionBankPanelProps,
} from './OptionBankPanel';

export {
  GroupKeysAuditTable,
  type GroupKeyAuditRow,
  type GroupKeysAuditTableProps,
} from './GroupKeysAuditTable';

export {
  VisualImagePopover,
  type VisualImagePopoverProps,
} from './VisualImagePopover';
