import React, { useState, useRef, useId } from 'react';
import { IconPhoto, IconUpload, IconX } from '@tabler/icons-react';
import type { ContextResource } from '../../../services/testStorage';
// @ts-ignore
import r2StorageService from '../../../services/r2Storage';
import './classic-editor-warm-matte.css';

interface ImageResourceEditorProps {
    resource: ContextResource;
    onUpdate: (resource: ContextResource) => void;
    totalQuestions: number;
    readOnly?: boolean;
}

const FALLBACK_IMAGE_URL = 'https://placehold.co/400x300?text=Error';

export const ImageResourceEditor: React.FC<ImageResourceEditorProps> = ({
    resource,
    onUpdate,
    totalQuestions,
    readOnly = false
}) => {
    const [isUploading, setIsUploading] = useState(false);
    const [uploadError, setUploadError] = useState<string | null>(null);
    const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
    const fileInputRef = useRef<HTMLInputElement>(null);
    const titleId = useId();
    const startId = useId();
    const endId = useId();

    const handleChange = (field: keyof ContextResource, value: any) => {
        onUpdate({ ...resource, [field]: value });
    };

    const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        if (readOnly) return;
        const files = e.target.files;
        if (!files || files.length === 0) return;

        setIsUploading(true);
        setUploadError(null);

        const newImages = [...(resource.images || [])];
        let errorCount = 0;

        try {
            // Upload sequentially to avoid overwhelming the browser/network
            for (let i = 0; i < files.length; i++) {
                const file = files.item(i);
                if (!file) continue;

                // Validate file type
                if (!file.type.startsWith('image/')) {
                    errorCount++;
                    continue;
                }

                // Max size 10MB
                if (file.size > 10 * 1024 * 1024) {
                    errorCount++;
                    continue;
                }

                const result = await r2StorageService.uploadImage(file);
                newImages.push(result.url);
            }

            if (errorCount > 0) {
                setUploadError(`${errorCount} file(s) failed validation (must be image < 10MB)`);
            }

            handleChange('images', newImages);

            // Reset input
            if (fileInputRef.current) fileInputRef.current.value = '';
        } catch (error: any) {
            console.error('Image upload failed:', error);
            setUploadError(error.message || 'Failed to upload images');
        } finally {
            setIsUploading(false);
        }
    };

    const handleRemoveImage = (index: number) => {
        if (readOnly) return;
        const newImages = [...(resource.images || [])];
        newImages.splice(index, 1);
        handleChange('images', newImages);
    };

    const images = resource.images || [];

    return (
        <div className="ce-panel">
            <div className="ce-panel-header">
                <div className="ce-panel-header-main">
                    <h3 className="ce-panel-title" style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                        <IconPhoto size={20} style={{ color: 'var(--ce-accent)', flexShrink: 0 }} aria-hidden="true" />
                        <span>Image Resource Editor</span>
                    </h3>
                    <p className="ce-panel-subtitle">Manage images for this question group.</p>
                </div>
            </div>

            <div className="ce-panel-body">
                {/* Title */}
                <div className="ce-field">
                    <label htmlFor={titleId} className="ce-label">Title</label>
                    <input
                        id={titleId}
                        type="text"
                        className="ce-input"
                        value={resource.title}
                        disabled={readOnly}
                        onChange={(e) => !readOnly && handleChange('title', e.target.value)}
                        placeholder="e.g. Activity 2 Images"
                    />
                </div>

                {/* Image Gallery */}
                <div className="ce-card ce-card--sage-inset ce-stack">
                    <div className="ce-row ce-row--between ce-row--wrap">
                        <span className="ce-label" style={{ color: 'var(--ce-heading)' }}>
                            Images ({images.length})
                        </span>
                        <button
                            type="button"
                            className="ce-btn ce-btn--secondary ce-btn--sm"
                            onClick={() => !readOnly && fileInputRef.current?.click()}
                            disabled={readOnly || isUploading}
                        >
                            {isUploading ? (
                                <span className="ce-spinner ce-spinner--sm" aria-hidden="true" />
                            ) : (
                                <IconUpload size={14} aria-hidden="true" />
                            )}
                            <span>Add Images</span>
                        </button>
                        <input
                            type="file"
                            accept="image/*"
                            multiple
                            ref={fileInputRef}
                            style={{ display: 'none' }}
                            aria-label="Upload resource images"
                            onChange={handleFileUpload}
                        />
                    </div>

                    {isUploading && (
                        <div className="ce-row" style={{ justifyContent: 'center' }} role="status">
                            <span className="ce-spinner ce-spinner--sm" aria-hidden="true" />
                            <span className="ce-hint">Uploading...</span>
                        </div>
                    )}

                    {uploadError && (
                        <div className="ce-notice ce-notice--danger" role="alert">
                            {uploadError}
                        </div>
                    )}

                    {images.length === 0 ? (
                        <div className="ce-image-drop-empty">
                            <p className="ce-hint">No images uploaded yet.</p>
                            <button
                                type="button"
                                className="ce-btn ce-btn--secondary ce-btn--sm"
                                onClick={() => !readOnly && fileInputRef.current?.click()}
                                disabled={readOnly || isUploading}
                            >
                                Select Files
                            </button>
                        </div>
                    ) : (
                        <div className="ce-image-grid">
                            {images.map((url, index) => {
                                const imageKey = `${index}-${url}`;
                                const effectiveSrc = failedImages[imageKey] ? FALLBACK_IMAGE_URL : url;
                                return (
                                    <div key={index} className="ce-image-tile">
                                        <img
                                            src={effectiveSrc}
                                            alt={`Resource image ${index + 1}`}
                                            onError={() => {
                                                setFailedImages((prev) =>
                                                    prev[imageKey] ? prev : { ...prev, [imageKey]: true }
                                                );
                                            }}
                                        />
                                        {!readOnly && (
                                            <button
                                                type="button"
                                                className="ce-icon-btn ce-icon-btn--danger-solid ce-image-tile-remove"
                                                aria-label={`Remove image ${index + 1}`}
                                                onClick={() => handleRemoveImage(index)}
                                            >
                                                <IconX size={14} aria-hidden="true" />
                                            </button>
                                        )}
                                        <span className="ce-badge ce-badge--dark ce-image-tile-badge">
                                            #{index + 1}
                                        </span>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>

                {/* Question Range */}
                <div className="ce-field">
                    <span className="ce-label">Associated Questions</span>
                    <div className="ce-row ce-row--grow">
                        <div className="ce-field">
                            <label htmlFor={startId} className="ce-label ce-label--sub">
                                Start Question
                            </label>
                            <input
                                id={startId}
                                type="number"
                                className="ce-input"
                                min={1}
                                max={totalQuestions}
                                disabled={readOnly}
                                value={resource.questionStart || 1}
                                onChange={(e) => !readOnly && handleChange('questionStart', parseInt(e.target.value, 10) || 1)}
                            />
                        </div>
                        <div className="ce-field">
                            <label htmlFor={endId} className="ce-label ce-label--sub">
                                End Question
                            </label>
                            <input
                                id={endId}
                                type="number"
                                className="ce-input"
                                min={resource.questionStart || 1}
                                max={totalQuestions}
                                disabled={readOnly}
                                value={resource.questionEnd || totalQuestions}
                                onChange={(e) => !readOnly && handleChange('questionEnd', parseInt(e.target.value, 10) || totalQuestions)}
                            />
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
};
