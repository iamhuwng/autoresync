import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import MaterialPagination from './MaterialPagination';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function setup() {
  const onLoadMore = vi.fn();
  const props = { count: 25, hasMore: true, loading: false, scopeKey: 'public', onLoadMore };
  const view = render(<MaterialPagination {...props} />);
  Object.defineProperty(document, 'scrollingElement', { configurable: true,
    value: { scrollTop: 1000, clientHeight: window.innerHeight, scrollHeight: 1000 + window.innerHeight } });
  return { props, ...view };
}

describe('MaterialPagination', () => {
  it('renders no footer while idle', () => {
    const { props } = setup();
    expect(screen.queryByText(/loaded/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(props.onLoadMore).not.toHaveBeenCalled();
  });

  it('requires a downward wheel at the bottom and locks until the page finishes', () => {
    const { props, rerender } = setup();
    expect(props.onLoadMore).not.toHaveBeenCalled();
    document.scrollingElement.scrollTop = 900;
    fireEvent.wheel(window, { deltaY: 100 });
    document.scrollingElement.scrollTop = 1000;
    fireEvent.wheel(window, { deltaY: -100 });
    fireEvent.wheel(window, { deltaY: 100, ctrlKey: true });
    expect(props.onLoadMore).not.toHaveBeenCalled();
    fireEvent.wheel(window, { deltaY: 100 });
    fireEvent.wheel(window, { deltaY: 100 });
    expect(props.onLoadMore).toHaveBeenCalledExactlyOnceWith('wheel');
    rerender(<MaterialPagination {...props} loading />);
    fireEvent.wheel(window, { deltaY: 100 });
    expect(props.onLoadMore).toHaveBeenCalledTimes(1);
    rerender(<MaterialPagination {...props} count={50} />);
    expect(props.onLoadMore).toHaveBeenCalledTimes(1);
    fireEvent.wheel(window, { deltaY: 100 });
    expect(props.onLoadMore).toHaveBeenCalledTimes(2);
    rerender(<MaterialPagination {...props} count={51} hasMore={false} />);
    fireEvent.wheel(window, { deltaY: 100 });
    expect(props.onLoadMore).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows progress while a wheel request is pending', async () => {
    const { props, rerender } = setup();
    let finishRequest;
    props.onLoadMore.mockImplementationOnce(() => new Promise((resolve) => { finishRequest = resolve; }));
    fireEvent.wheel(window, { deltaY: 100 });
    expect(props.onLoadMore).toHaveBeenCalledExactlyOnceWith('wheel');
    rerender(<MaterialPagination {...props} loading />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading more');

    await act(async () => finishRequest());
    rerender(<MaterialPagination {...props} loading={false} />);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('ignores wheel gestures in dialogs or scrollable panels', () => {
    const { props } = setup();
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    document.body.append(dialog);
    fireEvent.wheel(window, { deltaY: 100 });
    dialog.remove();
    const panel = document.createElement('div');
    panel.style.overflowY = 'auto';
    Object.defineProperty(panel, 'scrollHeight', { value: 200 });
    Object.defineProperty(panel, 'clientHeight', { value: 100 });
    document.body.append(panel);
    fireEvent.wheel(panel, { deltaY: 100 });
    panel.remove();
    expect(props.onLoadMore).not.toHaveBeenCalled();
  });
  it('loads once when the collection itself scrolls down to the boundary', () => {
    const onLoadMore = vi.fn();
    const root = document.createElement('div');
    document.body.append(root);
    Object.defineProperties(root, {
      clientHeight: { value: 500 },
      scrollHeight: { value: 900 },
    });
    const view = render(<MaterialPagination count={25} hasMore loading={false}
      onLoadMore={onLoadMore} getScrollRoot={() => root} />);
    root.scrollTop = 390;
    fireEvent.scroll(root);
    fireEvent.wheel(root, { deltaY: 100 });
    root.scrollTop = 400;
    fireEvent.wheel(document.body, { deltaY: 100 });
    expect(onLoadMore).not.toHaveBeenCalled();
    fireEvent.scroll(root);
    fireEvent.wheel(root, { deltaY: 100 });
    expect(onLoadMore).toHaveBeenCalledExactlyOnceWith('scroll');
    view.unmount();
    root.remove();
  });
});
