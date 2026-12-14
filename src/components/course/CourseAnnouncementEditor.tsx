import { useFeatureTracking } from '../../hooks/useFeatureTracking';
import { FEATURE_IDS } from '../../config/featureRegistry';
import { useState, useRef } from 'react';
import { toast } from '../modern/ToastNotification';
import './CourseSubsurfaces.css';
import r2StorageService from '../../services/r2Storage';

interface Attachment {
  name: string;
  url: string;
  type: string;
  size: number;
}

interface CourseAnnouncementEditorProps {
  courseName?: string;
  onSubmit: (data: {
    title: string;
    content: string;
    attachments: Attachment[];
    targetClassIds: string[];
  }) => Promise<void>;
  classes?: { id: string; name: string }[]; // For targeting specific classes
  onCancel?: () => void;
  initialData?: any;
  isSubmitting?: boolean;
}

export function CourseAnnouncementEditor({
  courseName,
  onSubmit,
  classes = [],
  onCancel,
  initialData,
  isSubmitting = false,
}: CourseAnnouncementEditorProps) {
  const { trackAction } = useFeatureTracking(FEATURE_IDS.courses, { trackPageView: false });
  const [title, setTitle] = useState(initialData?.title || '');
  const [content, setContent] = useState(initialData?.content || '');
  const [attachments, setAttachments] = useState<Attachment[]>(initialData?.attachments || []);
  const [targetClassIds, setTargetClassIds] = useState<string[]>(initialData?.targetClassIds || []);
  const [isUploading, setIsUploading] = useState(false);

  const fileRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Simple formatting functions (same as PassageEditorPanel)
  const insertFormatting = (before: string, after: string) => {
    trackAction('formatAnnouncement');
    const textarea = textareaRef.current;
    if (!textarea) return;

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const selectedText = content.substring(start, end);
    const newText = content.substring(0, start) + before + selectedText + after + content.substring(end);

    setContent(newText);

    // Restore cursor position in next tick
    setTimeout(() => {
      textarea.focus();
      textarea.setSelectionRange(start + before.length, end + before.length);
    }, 0);
  };

  const handleFileUpload = async (file: File | null) => {
    if (!file) return;

    trackAction('uploadAnnouncementAttachment');
    setIsUploading(true);
    try {
      // Upload directly to permanent storage (not temp)
      // Announcement attachments should persist indefinitely
      const result = await r2StorageService.uploadFilePermanent(file, 'announcements');

      const newAttachment: Attachment = {
        name: file.name,
        url: result.url,
        type: file.type,
        size: file.size,
      };

      setAttachments((prev) => [...prev, newAttachment]);
    } catch (error) {
      console.error('Upload failed:', error);
      toast.error('Failed to upload file. Please try again.');
    } finally {
      setIsUploading(false);
    }
  };

  const handleRemoveAttachment = (index: number) => {
    trackAction('removeAnnouncementAttachment');
    setAttachments((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSubmit = async () => {
    if (!title.trim() || !content.trim()) {
      return;
    }

    try {
      // The course profile tracks the post when it submits the announcement.
      await onSubmit({
        title,
        content,
        attachments,
        targetClassIds,
      });
    } catch {
      toast.error('Failed to post announcement.');
    }
  };

  const formatFileSize = (bytes: number) => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
  };

  return (
    <div className="course-subsurface">
      {courseName && <strong>{courseName}</strong>}
      <label>
        Announcement Title
        <input
          required
          placeholder="e.g., Midterm Exam Schedule Change"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      {classes.length > 0 && (
        <fieldset>
          <legend>Send to Specific Classes (Optional)</legend>
          {!targetClassIds.length && <small>All enrolled students</small>}
          <div className="course-row">
            {classes.map((row) => (
              <label key={row.id}>
                <input
                  type="checkbox"
                  checked={targetClassIds.includes(row.id)}
                  onChange={(e) =>
                    setTargetClassIds(
                      e.target.checked
                        ? [...targetClassIds, row.id]
                        : targetClassIds.filter((id) => id !== row.id),
                    )
                  }
                />
                {row.name}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <div role="group" aria-label="Markdown formatting" className="course-row">
        {(
          [
            ['B', 'Bold', '**', '**'],
            ['I', 'Italic', '*', '*'],
            ['H3', 'Heading 3', '### ', ''],
            ['List', 'List', '- ', ''],
          ] as const
        ).map(([key, label, before, after]) => (
          <button
            type="button"
            aria-label={label}
            key={key}
            onClick={() => insertFormatting(before, after)}
          >
            {key}
          </button>
        ))}
        <input
          hidden
          type="file"
          ref={fileRef}
          onChange={(e) => {
            void handleFileUpload(e.target.files?.[0] ?? null);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          disabled={isUploading || isSubmitting}
          onClick={() => fileRef.current?.click()}
        >
          {isUploading ? 'Uploading...' : 'Attach File'}
        </button>
      </div>
      <textarea
        rows={8}
        aria-label="Announcement content"
        ref={textareaRef}
        value={content}
        onChange={(e) => setContent(e.target.value)}
        placeholder="Write your announcement here..."
      />
      {attachments.map((file, i) => (
        <div className="course-row" key={file.url + i}>
          {file.name} <small>{formatFileSize(file.size)}</small>
          <button
            type="button"
            aria-label={'Remove ' + file.name}
            onClick={() => handleRemoveAttachment(i)}
          >
            Remove
          </button>
        </div>
      ))}
      <div className="teacher-confirm-dialog__actions">
        {onCancel && (
          <button type="button" onClick={onCancel} disabled={isSubmitting}>
            Cancel
          </button>
        )}
        <button
          type="button"
          className="is-primary"
          onClick={handleSubmit}
          disabled={isSubmitting || isUploading || !title.trim() || !content.trim()}
        >
          Post Announcement
        </button>
      </div>
    </div>
  );
}
export default CourseAnnouncementEditor;
