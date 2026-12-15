import React from 'react';
import { EditorLayoutProps } from './EditorLayoutTypes';
import { EditTestFrame } from '../EditTestFrame';
import '../classic-editor-warm-matte.css';

export interface BaseEditorLayoutProps extends EditorLayoutProps {
    skillTheme: 'reading' | 'listening';
}

export const BaseEditorLayout: React.FC<BaseEditorLayoutProps> = (props) => {
    const {
        activeTab,
        questionList,
        resourceManager,
        questionEditor,
        singleQuestionCreator,
        bulkQuestionCreator,
        answerKeySelector,
        answerKeyEditor,
        showEditor,
        showSingleCreator,
        showBulkCreator,
        skillTheme,
        ...frameProps
    } = props;

    return (
        <EditTestFrame {...frameProps} activeTab={activeTab}>
            {/* Context Tab: Full Width Resource Manager */}
            {activeTab === 'context' && (
                <div className="ce-context-full" data-skill-theme={skillTheme}>
                    {resourceManager}
                </div>
            )}

            {/* Questions Tab: Split Layout */}
            {activeTab === 'questions' && (
                <div className="ce-split" data-skill-theme={skillTheme}>
                    {/* Left Panel: Question List */}
                    <div className="ce-split-left">
                        <div className="ce-sheet">
                            {questionList}
                        </div>
                    </div>

                    {/* Right Panel: Editor or Placeholder */}
                    <div className="ce-split-right">
                        {showEditor ? (
                            <div className="ce-sheet ce-sheet--editor ce-sheet--accent-top">
                                {showSingleCreator
                                    ? singleQuestionCreator
                                    : showBulkCreator
                                        ? bulkQuestionCreator
                                        : questionEditor}
                            </div>
                        ) : (
                            <div className="ce-empty-state">
                                <p className="ce-empty-state-title">Select a question to edit</p>
                                <p className="ce-empty-state-sub">Detailed editor will appear here</p>
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* Answer Key Tab: Split Layout */}
            {activeTab === 'answerKey' && (
                <div className="ce-split" data-skill-theme={skillTheme}>
                    {/* Left Panel: Answer Key Selector */}
                    <div className="ce-split-left">
                        <div className="ce-sheet">
                            {answerKeySelector}
                        </div>
                    </div>

                    {/* Right Panel: Answer Key Editor */}
                    <div className="ce-split-right">
                        {showEditor ? (
                            <div className="ce-sheet ce-sheet--editor ce-sheet--accent-top">
                                {answerKeyEditor}
                            </div>
                        ) : (
                            <div className="ce-empty-state">
                                <p className="ce-empty-state-title">Select an option to edit answers</p>
                                <p className="ce-empty-state-sub">Answer key editor will appear here</p>
                            </div>
                        )}
                    </div>
                </div>
            )}
        </EditTestFrame>
    );
};
