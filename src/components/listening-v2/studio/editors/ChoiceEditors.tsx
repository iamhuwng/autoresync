import React from 'react';
import type {
  ListeningV2MultipleChoiceGroup,
  ListeningV2MultipleSelectGroup,
} from '../../../../types/listeningV2.types';
import type { ListeningV2StudioEditorProps } from '../listeningV2Studio.types';
import { MultipleChoiceEditor } from './MultipleChoiceEditor';
import { MultipleSelectEditor } from './MultipleSelectEditor';

export type ChoiceStudioGroup =
  | ListeningV2MultipleChoiceGroup
  | ListeningV2MultipleSelectGroup;

export const ChoiceEditors: React.FC<ListeningV2StudioEditorProps<ChoiceStudioGroup>> = (props) => {
  if (props.group.taskType === 'multiple-choice') {
    return <MultipleChoiceEditor {...props} group={props.group} />;
  }
  return <MultipleSelectEditor {...props} group={props.group} />;
};
