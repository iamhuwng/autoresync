import React, { useRef, useState, useEffect, useId } from 'react';
import r2StorageService from '../services/r2Storage';
import { NativeDialog } from './assignment/NativeDialog';
import { TeacherConfirmDialog } from './teacher-ui/TeacherConfirmDialog';
import './test/editor/classic-editor-warm-matte.css';

/**
 * PassageEditorPanel - Right panel for editing individual passages
 * Matches QuestionEditorPanel design
 * Features rich text editing with resizable content area
 */
const PassageEditorPanel = ({
  passage,
  passageIndex,
  totalPassages,
  onUpdate,
  onClose,
  onPrevious,
  onNext,
  isFirst,
  isLast,
  quizQuestionsLength,
  readOnly = false,
}) => {
  const textareaRef = useRef(null);
  const [showImageUpload, setShowImageUpload] = useState(false);
  const [isAuthenticating] = useState(false);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState(null);
  const [confirmRemoveImage, setConfirmRemoveImage] = useState(false);

  const titleId = useId();
  const contentId = useId();
  const startId = useId();
  const endId = useId();

  const handleChange = (field, value) => {
    if (readOnly) return;
    const updated = { ...passage, [field]: value };
    onUpdate(updated);
  };

  const insertFormatting = (before, after) => {
    if (readOnly) return;
    const textarea = textareaRef.current;
    if (!textarea) return;

    const currentContent = passage.content || '';
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const selectedText = currentContent.substring(start, end);
    const newText =
      currentContent.substring(0, start) +
      before +
      selectedText +
      after +
      currentContent.substring(end);

    handleChange('content', newText);

    // Restore cursor position
    setTimeout(() => {
      textarea.focus();
      textarea.setSelectionRange(start + before.length, end + before.length);
    }, 0);
  };

  const handleBold = () => {
    insertFormatting('**', '**');
  };

  const handleItalic = () => {
    insertFormatting('*', '*');
  };

  const handleUnderline = () => {
    insertFormatting('<u>', '</u>');
  };

  const handleHeading = () => {
    insertFormatting('### ', '');
  };

  const handleBulletList = () => {
    if (!textareaRef.current) return;
    insertFormatting('\n- ', '');
  };

  const handleImageUploadClick = () => {
    if (readOnly) return;
    setShowImageUpload(true);
    setUploadError(null);
  };

  const handleCloseUploadDialog = () => {
    if (isUploading) return;
    setShowImageUpload(false);
    setIsAuthenticated(false);
    setUploadError(null);
  };

  // R2 doesn't need authentication - always ready
  const handleAuthenticate = async () => {
    setIsAuthenticated(true);
  };

  const processFileRef = useRef(null);
  const processFile = async (file) => {
    if (!file || readOnly) return;

    // Validate file type
    const validTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
    if (!validTypes.includes(file.type)) {
      setUploadError('Please upload a valid image file (JPEG, PNG, GIF, or WebP)');
      return;
    }

    // Validate file size (max 10MB)
    const maxSize = 10 * 1024 * 1024;
    if (file.size > maxSize) {
      setUploadError('Image size must be less than 10MB');
      return;
    }

    setIsUploading(true);
    setUploadError(null);

    try {
      const imageData =
        passage.type === 'image'
          ? await r2StorageService.uploadImageReplacement(file, passage.imageUrl)
          : await r2StorageService.uploadImage(file);

      if (passage.type === 'image') {
        handleChange('imageUrl', imageData.url);
      } else {
        const imageMarkdown = `\n![${file.name}](${imageData.url})\n`;
        insertFormatting(imageMarkdown, '');
      }

      setShowImageUpload(false);
      setIsAuthenticated(false);
    } catch (err) {
      console.error('Upload error:', err);
      setUploadError(err.message || 'Failed to upload image. Please try again.');

      if (err.message?.includes('authentication') || err.message?.includes('token')) {
        setIsAuthenticated(false);
      }
    } finally {
      setIsUploading(false);
    }
  };
  processFileRef.current = processFile;

  const handleImageUpload = (e) => {
    const file = e.target.files?.[0];
    if (file) {
      processFile(file);
      e.target.value = '';
    }
  };

  // Enable pasting from clipboard when modal is open and authenticated
  useEffect(() => {
    if (!showImageUpload || !isAuthenticated) return;

    const handlePaste = (e) => {
      const items = e.clipboardData?.items;
      if (!items) return;

      for (let i = 0; i < items.length; i++) {
        if (items[i].type.indexOf('image') !== -1) {
          e.preventDefault();
          const file = items[i].getAsFile();
          processFileRef.current?.(file);
          break;
        }
      }
    };

    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [showImageUpload, isAuthenticated]);

  return (
    <div className="ce-panel">
      {/* Header */}
      <div className="ce-panel-header">
        <div className="ce-panel-header-main">
          <h3 className="ce-panel-title">
            Editing Passage {passageIndex + 1} of {totalPassages}
          </h3>
          <p className="ce-panel-subtitle">Changes are saved automatically</p>
        </div>

        <button
          type="button"
          className="ce-icon-btn ce-icon-btn--ghost"
          onClick={onClose}
          aria-label="Close passage editor"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>

      {/* Content */}
      <div className="ce-panel-body">
        {/* Title */}
        <div className="ce-field">
          <label htmlFor={titleId} className="ce-label">
            Passage Title *
          </label>
          <input
            id={titleId}
            type="text"
            className="ce-input"
            value={passage.title || ''}
            disabled={readOnly}
            onChange={(e) => handleChange('title', e.target.value)}
            placeholder="Enter passage title..."
          />
        </div>

        {/* Image Preview & Management */}
        {(passage.type === 'image' || passage.imageUrl) && (
          <div className="ce-card ce-notice--dashed ce-stack" style={{ alignItems: 'center' }}>
            {passage.imageUrl ? (
              <>
                <img
                  src={passage.imageUrl}
                  alt="Passage"
                  className="ce-preview-img"
                />
                <div className="ce-row ce-row--wrap">
                  <button
                    type="button"
                    className="ce-btn ce-btn--secondary ce-btn--sm"
                    disabled={readOnly}
                    onClick={handleImageUploadClick}
                  >
                    Replace Image
                  </button>
                  <button
                    type="button"
                    className="ce-btn ce-btn--danger ce-btn--sm"
                    disabled={readOnly}
                    onClick={() => setConfirmRemoveImage(true)}
                  >
                    Remove
                  </button>
                </div>
              </>
            ) : (
              <div className="ce-stack ce-stack--sm" style={{ alignItems: 'center' }}>
                <p className="ce-hint">No image uploaded yet</p>
                <button
                  type="button"
                  className="ce-btn ce-btn--primary ce-btn--sm"
                  disabled={readOnly}
                  onClick={handleImageUploadClick}
                >
                  Upload Image
                </button>
              </div>
            )}
          </div>
        )}

        {/* Content with Rich Text Toolbar */}
        <div className="ce-field">
          <label htmlFor={contentId} className="ce-label">
            Passage Content *
          </label>

          <div>
            {/* Rich Text Toolbar */}
            <div className="ce-rte-toolbar" role="toolbar" aria-label="Passage formatting">
              <button
                type="button"
                className="ce-rte-btn"
                onClick={handleBold}
                disabled={readOnly}
                title="Bold (Markdown: **text**)"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M15.6 10.79c.97-.67 1.65-1.77 1.65-2.79 0-2.26-1.75-4-4-4H7v14h7.04c2.09 0 3.71-1.7 3.71-3.79 0-1.52-.86-2.82-2.15-3.42zM10 6.5h3c.83 0 1.5.67 1.5 1.5s-.67 1.5-1.5 1.5h-3v-3zm3.5 9H10v-3h3.5c.83 0 1.5.67 1.5 1.5s-.67 1.5-1.5 1.5z" />
                </svg>
                <span>Bold</span>
              </button>

              <button
                type="button"
                className="ce-rte-btn"
                onClick={handleItalic}
                disabled={readOnly}
                title="Italic (Markdown: *text*)"
                style={{ fontStyle: 'italic' }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M10 4v3h2.21l-3.42 8H6v3h8v-3h-2.21l3.42-8H18V4z" />
                </svg>
                <span>Italic</span>
              </button>

              <button
                type="button"
                className="ce-rte-btn"
                onClick={handleUnderline}
                disabled={readOnly}
                title="Underline (HTML: <u>text</u>)"
                style={{ textDecoration: 'underline' }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M12 17c3.31 0 6-2.69 6-6V3h-2.5v8c0 1.93-1.57 3.5-3.5 3.5S8.5 12.93 8.5 11V3H6v8c0 3.31 2.69 6 6 6zm-7 2v2h14v-2H5z" />
                </svg>
                <span>Underline</span>
              </button>

              <div className="ce-rte-sep" aria-hidden="true" />

              <button
                type="button"
                className="ce-rte-btn"
                onClick={handleHeading}
                disabled={readOnly}
                title="Heading (Markdown: ### text)"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <path d="M4 12h8m-8-6h16M4 18h16" />
                </svg>
                <span>Heading</span>
              </button>

              <button
                type="button"
                className="ce-rte-btn"
                onClick={handleBulletList}
                disabled={readOnly}
                title="Bullet List (Markdown: - item)"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <line x1="8" y1="6" x2="21" y2="6" />
                  <line x1="8" y1="12" x2="21" y2="12" />
                  <line x1="8" y1="18" x2="21" y2="18" />
                  <line x1="3" y1="6" x2="3.01" y2="6" />
                  <line x1="3" y1="12" x2="3.01" y2="12" />
                  <line x1="3" y1="18" x2="3.01" y2="18" />
                </svg>
                <span>List</span>
              </button>

              <div className="ce-rte-sep" aria-hidden="true" />

              <button
                type="button"
                className="ce-rte-btn"
                onClick={handleImageUploadClick}
                disabled={readOnly}
                title="Insert Image (Upload to Cloud Storage)"
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                  <circle cx="8.5" cy="8.5" r="1.5" />
                  <polyline points="21 15 16 10 5 21" />
                </svg>
                <span>Image</span>
              </button>
            </div>

            {/* Resizable Textarea */}
            <textarea
              id={contentId}
              ref={textareaRef}
              className="ce-textarea ce-textarea--passage"
              value={passage.content || ''}
              disabled={readOnly}
              onChange={(e) => handleChange('content', e.target.value)}
              placeholder="Enter passage content..."
            />
          </div>

          <p className="ce-hint ce-hint--italic">
            Supports Markdown formatting: **bold**, *italic*, ### heading, - list
          </p>
        </div>

        {/* Question Range */}
        <div className="ce-field">
          <span className="ce-label">Question Range</span>
          <div className="ce-row" style={{ alignItems: 'flex-end' }}>
            <div className="ce-field" style={{ flex: 1 }}>
              <label htmlFor={startId} className="ce-label ce-label--sub">
                Start
              </label>
              <input
                id={startId}
                type="number"
                className="ce-input"
                min={1}
                max={quizQuestionsLength}
                disabled={readOnly}
                value={passage.questionStart || 1}
                onChange={(e) => handleChange('questionStart', parseInt(e.target.value, 10) || 1)}
              />
            </div>
            <span className="ce-hint" style={{ paddingBottom: '0.55rem', fontWeight: 600 }}>
              to
            </span>
            <div className="ce-field" style={{ flex: 1 }}>
              <label htmlFor={endId} className="ce-label ce-label--sub">
                End
              </label>
              <input
                id={endId}
                type="number"
                className="ce-input"
                min={passage.questionStart || 1}
                max={quizQuestionsLength}
                disabled={readOnly}
                value={passage.questionEnd || quizQuestionsLength}
                onChange={(e) => handleChange('questionEnd', parseInt(e.target.value, 10) || quizQuestionsLength)}
              />
            </div>
          </div>
          <p className="ce-hint">
            This passage will be associated with questions {passage.questionStart} through {passage.questionEnd}
          </p>
        </div>
      </div>

      {/* Footer Navigation */}
      <div className="ce-panel-footer">
        <button
          type="button"
          className="ce-btn ce-btn--secondary ce-btn--sm"
          onClick={onPrevious}
          disabled={isFirst}
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <polyline points="15 18 9 12 15 6" />
          </svg>
          <span>Previous</span>
        </button>

        <button
          type="button"
          className="ce-btn ce-btn--secondary ce-btn--sm"
          onClick={onNext}
          disabled={isLast}
        >
          <span>Next</span>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <polyline points="9 18 15 12 9 6" />
          </svg>
        </button>
      </div>

      {/* Image Upload Dialog */}
      <NativeDialog
        opened={showImageUpload}
        onClose={handleCloseUploadDialog}
        title="Insert Image"
        size="md"
        busy={isUploading}
        closeOnBackdropClick={!isUploading}
        className="ce-dialog"
      >
        <div className="ce-stack">
          {!isAuthenticated && (
            <>
              <p className="ce-hint" style={{ fontSize: '0.84rem' }}>
                <strong>Step 1:</strong> Click to enable cloud upload
              </p>
              <button
                type="button"
                className="ce-btn ce-btn--primary ce-btn--full"
                onClick={handleAuthenticate}
                disabled={isAuthenticating}
              >
                {isAuthenticating ? 'Connecting...' : 'Enable Cloud Upload'}
              </button>
            </>
          )}

          {isAuthenticated && (
            <>
              <div className="ce-notice ce-notice--info">
                Ready for upload. Select an image file or paste from your clipboard.
              </div>
              <p className="ce-hint" style={{ fontSize: '0.84rem' }}>
                <strong>Step 2:</strong> Choose an image file to upload
              </p>
              <input
                type="file"
                accept="image/jpeg,image/png,image/gif,image/webp"
                aria-label="Choose passage image file"
                className="ce-file-input"
                onChange={handleImageUpload}
                disabled={isUploading}
              />
              {isUploading && (
                <div className="ce-row" role="status">
                  <span className="ce-spinner ce-spinner--sm" aria-hidden="true" />
                  <span className="ce-hint" style={{ fontWeight: 600 }}>
                    Uploading image to R2...
                  </span>
                </div>
              )}
            </>
          )}

          {uploadError && (
            <div className="ce-notice ce-notice--danger" role="alert">
              <strong style={{ display: 'block', marginBottom: '0.2rem' }}>Upload Error</strong>
              <span>{uploadError}</span>
            </div>
          )}

          {!isAuthenticated && !uploadError && (
            <div className="ce-notice">
              <strong>Note:</strong> Images will be uploaded to cloud storage (Cloudflare R2) and made publicly accessible.
              <br />
              Supported formats: JPEG, PNG, GIF, WebP (max 10MB).
            </div>
          )}
        </div>
      </NativeDialog>

      <TeacherConfirmDialog
        open={confirmRemoveImage}
        title="Remove Passage Image"
        message="Remove this image from the passage?"
        confirmLabel="Remove"
        cancelLabel="Cancel"
        tone="danger"
        onCancel={() => setConfirmRemoveImage(false)}
        onConfirm={() => {
          onUpdate({ ...passage, imageUrl: '', type: 'text' });
          setConfirmRemoveImage(false);
        }}
      />
    </div>
  );
};

export default PassageEditorPanel;
