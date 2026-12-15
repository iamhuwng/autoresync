import '@testing-library/jest-dom';

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockNavigate, mockUseAuth, mockUploadImage, mockUploadImageReplacement } = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  mockUseAuth: vi.fn(),
  mockUploadImage: vi.fn(),
  mockUploadImageReplacement: vi.fn(),
}));

vi.mock('react-router-dom', () => ({
  useNavigate: () => mockNavigate,
}));

vi.mock('../../../hooks/useAuth', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('../../../services/r2Storage', () => ({
  default: {
    uploadImage: mockUploadImage,
    uploadImageReplacement: mockUploadImageReplacement,
  },
}));

import { EditTestFrame } from './EditTestFrame';
import { BaseEditorLayout } from './layouts/BaseEditorLayout';
import { QuestionList } from './QuestionList';
import { ImageResourceEditor } from './ImageResourceEditor';
import AnswerKeyPanel from '../../AnswerKeyPanel';
// @ts-ignore
import PassageEditorPanel from '../../PassageEditorPanel';
// @ts-ignore
import SingleQuestionCreator from '../../SingleQuestionCreator';
import TestCreationRedirectPage from '../../../pages/TestCreationRedirectPage';

describe('Classic Test Editor Warm-Matte Surfaces', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('EditTestFrame supports inline title edit, tabs, settings actions, and readOnly state', () => {
    const onTitleChange = vi.fn();
    const onTabChange = vi.fn();
    const onSave = vi.fn();
    const onBulkSetTimer = vi.fn();

    const { rerender } = render(
      <EditTestFrame
        title="Listening Mock 1"
        onTitleChange={onTitleChange}
        activeTab="questions"
        onTabChange={onTabChange}
        onSave={onSave}
        onCancel={vi.fn()}
        isSaving={false}
        questionCount={4}
        resourceCount={2}
        duration={30}
        onDurationChange={vi.fn()}
        onBulkSetTimer={onBulkSetTimer}
        isPublic={false}
        onIsPublicChange={vi.fn()}
        onOpenPracticeSettings={vi.fn()}
      >
        <div>Body Content</div>
      </EditTestFrame>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Listening Mock 1/i }));
    const titleInput = screen.getByLabelText('Test title');
    fireEvent.change(titleInput, { target: { value: 'Updated Listening Mock' } });
    fireEvent.keyDown(titleInput, { key: 'Enter' });
    expect(onTitleChange).toHaveBeenCalledWith('Updated Listening Mock');

    fireEvent.click(screen.getByRole('tab', { name: /Settings/i }));
    expect(onTabChange).toHaveBeenCalledWith('settings');

    rerender(
      <EditTestFrame
        title="Listening Mock 1"
        onTitleChange={onTitleChange}
        activeTab="settings"
        onTabChange={onTabChange}
        onSave={onSave}
        onCancel={vi.fn()}
        isSaving={false}
        onBulkSetTimer={onBulkSetTimer}
        isPublic={false}
        onIsPublicChange={vi.fn()}
        onOpenPracticeSettings={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Apply to All' }));
    expect(onBulkSetTimer).toHaveBeenCalledWith(30);

    rerender(
      <EditTestFrame
        title="Listening Mock 1"
        onTitleChange={onTitleChange}
        activeTab="questions"
        onTabChange={onTabChange}
        onSave={onSave}
        onCancel={vi.fn()}
        isSaving={false}
        readOnly
      />,
    );

    expect(screen.getByText(/View Only — This test belongs to another teacher/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'View Only' })).toBeDisabled();
  });

  it('BaseEditorLayout renders split panes and placeholder states', () => {
    render(
      <BaseEditorLayout
        skillTheme="listening"
        title="Split Test"
        onTitleChange={vi.fn()}
        activeTab="questions"
        onTabChange={vi.fn()}
        onSave={vi.fn()}
        onCancel={vi.fn()}
        isSaving={false}
        questionList={<div>Question List Slot</div>}
        resourceManager={<div>Resource Manager Slot</div>}
        questionEditor={<div>Question Editor Slot</div>}
        singleQuestionCreator={<div>Single Creator Slot</div>}
        bulkQuestionCreator={<div>Bulk Creator Slot</div>}
        answerKeySelector={<div>AK Selector</div>}
        answerKeyEditor={<div>AK Editor</div>}
        showEditor={false}
        showSingleCreator={false}
        showBulkCreator={false}
      />,
    );

    expect(screen.getByText('Question List Slot')).toBeInTheDocument();
    expect(screen.getByText('Select a question to edit')).toBeInTheDocument();
  });

  it('QuestionList selects items, edits timers, and deletes via native confirmation dialog', () => {
    const onSelect = vi.fn();
    const onDelete = vi.fn();
    const onUpdateTimer = vi.fn();

    render(
      <QuestionList
        questions={[
          { number: 1, type: 'multiple-choice', question: 'First question', timer: 15 },
          { number: 2, type: 'completion', question: 'Second question', timer: 25 },
        ]}
        editedQuestions={{}}
        selectedQuestionIndex={0}
        onQuestionSelect={onSelect}
        onAddQuestion={vi.fn()}
        onDeleteQuestion={onDelete}
        onUpdateQuestionTimer={onUpdateTimer}
        showAddOptions={false}
        onSelectSingle={vi.fn()}
        onSelectBulk={vi.fn()}
        onCancelAdd={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByText('Second question'));
    expect(onSelect).toHaveBeenCalledWith(1);

    fireEvent.doubleClick(screen.getByText('15s'));
    const timerInput = screen.getByLabelText('Timer for question 1');
    fireEvent.change(timerInput, { target: { value: '40' } });
    fireEvent.keyDown(timerInput, { key: 'Enter' });
    expect(onUpdateTimer).toHaveBeenCalledWith(0, expect.objectContaining({ timer: 40 }));

    fireEvent.click(screen.getByRole('button', { name: 'Delete question 1' }));
    expect(screen.getByRole('heading', { name: 'Delete Question' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onDelete).toHaveBeenCalledWith(0);
  });

  it('AnswerKeyPanel filters and edits answers inline', () => {
    const onUpdateAnswer = vi.fn();
    render(
      <AnswerKeyPanel
        questions={{
          0: { question: 'Where is Paris?', answer: 'France', type: 'completion' },
          1: { question: 'Color of sky?', answer: '', type: 'completion' },
        }}
        totalQuestions={2}
        onUpdateAnswer={onUpdateAnswer}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText(/1 missing answers/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Search answer key'), { target: { value: 'sky' } });
    expect(screen.queryByText(/Where is Paris/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Click to add answer/i }));
    const input = screen.getByLabelText('Answer for question 2');
    fireEvent.change(input, { target: { value: 'Blue' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onUpdateAnswer).toHaveBeenCalledWith(1, 'Blue');
  });

  it('PassageEditorPanel updates markdown and confirms image removal with native dialog', () => {
    const onUpdate = vi.fn();
    render(
      <PassageEditorPanel
        passage={{
          title: 'Passage One',
          content: 'Initial text',
          type: 'image',
          imageUrl: 'https://example.com/passage.png',
          questionStart: 1,
          questionEnd: 5,
        }}
        passageIndex={0}
        totalPassages={2}
        quizQuestionsLength={10}
        onUpdate={onUpdate}
        onClose={vi.fn()}
        onPrevious={vi.fn()}
        onNext={vi.fn()}
        isFirst
        isLast={false}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(screen.getByRole('heading', { name: 'Remove Passage Image' })).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove' }).at(-1)!);
    expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({ imageUrl: '', type: 'text' }));
  });

  it('SingleQuestionCreator validates inline without window.alert and creates questions in modal mode', () => {
    const onSave = vi.fn();
    const onClose = vi.fn();

    render(
      <SingleQuestionCreator
        show
        onClose={onClose}
        onSave={onSave}
        quizQuestionsLength={2}
        passages={[{ title: 'Passage A' }]}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Create Question' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Please enter a question.');
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/Question Type/i), { target: { value: 'completion' } });
    fireEvent.change(screen.getByLabelText(/Question Text/i), { target: { value: 'Water boils at _____ C.' } });
    fireEvent.change(screen.getByLabelText(/Correct Answer/i), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create Question' }));

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        question: 'Water boils at _____ C.',
        type: 'completion',
        answer: '100',
        number: 3,
      }),
    );
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('ImageResourceEditor renders gallery images and removes an image cleanly', () => {
    const onUpdate = vi.fn();
    render(
      <ImageResourceEditor
        resource={{
          id: 'img-1',
          type: 'image',
          title: 'Section 1 Diagrams',
          content: '',
          images: ['https://example.com/a.png', 'https://example.com/b.png'],
          questionStart: 1,
          questionEnd: 4,
        }}
        onUpdate={onUpdate}
        totalQuestions={10}
      />,
    );

    expect(screen.getByText('Images (2)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove image 1' }));
    expect(onUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ images: ['https://example.com/b.png'] }),
    );
  });

  it('TestCreationRedirectPage renders loading state and redirects when profile loads', () => {
    mockUseAuth.mockReturnValue({ profile: null });
    const { rerender } = render(<TestCreationRedirectPage />);
    expect(screen.getByRole('status')).toHaveTextContent('Redirecting to Materials...');
    expect(mockNavigate).not.toHaveBeenCalled();

    mockUseAuth.mockReturnValue({ profile: { uid: 'teacher-1', role: 'teacher' } });
    rerender(<TestCreationRedirectPage />);
    expect(mockNavigate).toHaveBeenCalledWith('/admin/materials?openCreateModal=true', { replace: true });
  });
});
