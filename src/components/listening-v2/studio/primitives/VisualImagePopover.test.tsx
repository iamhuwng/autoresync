import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  ListeningV2ImageUploadError,
  uploadListeningV2VisualImage,
} from '../../../../services/listening-v2/listeningV2ImageUpload.service';
import { VisualImagePopover } from './VisualImagePopover';

vi.mock('../../../../services/listening-v2/listeningV2ImageUpload.service', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../services/listening-v2/listeningV2ImageUpload.service')>();
  return {
    ...actual,
    uploadListeningV2VisualImage: vi.fn(),
  };
});

describe('VisualImagePopover', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects http://, protocol-relative //, and /temp/ URLs with role="alert"', () => {
    const onApply = vi.fn();
    render(
      <VisualImagePopover
        open
        imageUrl=""
        showAltField
        onApply={onApply}
        onClose={vi.fn()}
      />,
    );

    const urlInput = screen.getByLabelText(/Or paste permanent https:\/\/ image URL/i);
    const applyBtn = screen.getByRole('button', { name: /Apply image/i });

    fireEvent.change(urlInput, { target: { value: 'http://cdn.example.com/map.png' } });
    fireEvent.click(applyBtn);
    expect(screen.getByRole('alert')).toHaveTextContent(/valid https:\/\//i);
    expect(onApply).not.toHaveBeenCalled();

    fireEvent.change(urlInput, { target: { value: '//cdn.example.com/map.png' } });
    fireEvent.click(applyBtn);
    expect(screen.getByRole('alert')).toHaveTextContent(/valid https:\/\//i);

    fireEvent.change(urlInput, { target: { value: 'https://cdn.example.com/temp/images/u1/map.png' } });
    fireEvent.click(applyBtn);
    expect(screen.getByRole('alert')).toHaveTextContent(/temporary upload link/i);
    expect(onApply).not.toHaveBeenCalled();
  });

  it('applies valid permanent https:// URL and alt text', () => {
    const onApply = vi.fn();
    const onClose = vi.fn();
    render(
      <VisualImagePopover
        open
        imageUrl=""
        showAltField
        onApply={onApply}
        onClose={onClose}
      />,
    );

    fireEvent.change(screen.getByLabelText(/Or paste permanent https:\/\/ image URL/i), {
      target: { value: 'https://cdn.example.com/images/map.png' },
    });
    fireEvent.change(screen.getByLabelText(/Image description/i), {
      target: { value: 'Campus ground floor' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Apply image/i }));

    expect(onApply).toHaveBeenCalledWith({
      imageUrl: 'https://cdn.example.com/images/map.png',
      imageAlt: 'Campus ground floor',
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('uploads file via uploadListeningV2VisualImage with progress and surfaces errors', async () => {
    const mockUpload = vi.mocked(uploadListeningV2VisualImage);
    mockUpload.mockImplementationOnce(async (_file, opts) => {
      opts?.onProgress?.({ phase: 'uploading', percent: 55 });
      return {
        url: 'https://cdn.example.com/images/u1/promoted.png',
        key: 'images/u1/promoted.png',
        contentType: 'image/png',
        sizeBytes: 1024,
      };
    });

    const onApply = vi.fn();
    render(
      <VisualImagePopover open imageUrl="" onApply={onApply} onClose={vi.fn()} />,
    );

    const fileInput = screen.getByLabelText(/Upload image/i);
    const file = new File(['png-bytes'], 'map.png', { type: 'image/png' });
    fireEvent.change(fileInput, { target: { files: [file] } });

    await waitFor(() => {
      expect(onApply).toHaveBeenCalledWith({
        imageUrl: 'https://cdn.example.com/images/u1/promoted.png',
      });
    });

    // Error surfacing (e.g. owner_mismatch)
    mockUpload.mockRejectedValueOnce(
      new ListeningV2ImageUploadError('owner_mismatch', 'This is a temporary upload link — re-upload the image'),
    );
    fireEvent.change(fileInput, { target: { files: [file] } });
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/temporary upload link/i);
    });
  });

  it('supports Remove image and disables controls when disabled=true', () => {
    const onRemove = vi.fn();
    const { rerender } = render(
      <VisualImagePopover
        open
        imageUrl="https://cdn.example.com/images/map.png"
        onApply={vi.fn()}
        onRemove={onRemove}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Remove image/i }));
    expect(onRemove).toHaveBeenCalledTimes(1);

    rerender(
      <VisualImagePopover
        open
        disabled
        imageUrl="https://cdn.example.com/images/map.png"
        onApply={vi.fn()}
        onRemove={onRemove}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: /Apply image/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Remove image/i })).toBeDisabled();
  });
});
