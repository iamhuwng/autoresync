import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

async function loadBreadcrumbModule() {
  vi.resetModules();
  return import('./useBreadcrumbs');
}

describe('useBreadcrumbs', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-18T00:00:00.000Z'));
    document.body.innerHTML = '';
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('keeps only the last 10 breadcrumb entries', async () => {
    const { addBreadcrumb, getBreadcrumbs } = await loadBreadcrumbModule();

    for (let index = 0; index < 12; index += 1) {
      addBreadcrumb('click', `button-${index}`);
      vi.advanceTimersByTime(10);
    }

    const breadcrumbs = getBreadcrumbs();

    expect(breadcrumbs).toHaveLength(10);
    expect(breadcrumbs[0]?.target).toBe('button-2');
    expect(breadcrumbs[9]?.target).toBe('button-11');
  });

  it('captures delegated click and submit events using role and data-testid ONLY without raw DOM text', async () => {
    const { getBreadcrumbs, initBreadcrumbs } = await loadBreadcrumbModule();

    document.body.innerHTML = `
      <button id="save-button" data-testid="save-changes-btn">Save Nguyen Van An (an@school.edu)</button>
      <a id="plain-link" href="/student/courses/course-42?token=secret">Click student@school.edu</a>
      <form id="profile-form" name="Secret Profile Form" data-testid="profile-form"></form>
      <form id="plain-form" name="Another Raw Name"></form>
    `;

    initBreadcrumbs();
    initBreadcrumbs();

    document
      .getElementById('save-button')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document
      .getElementById('plain-link')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document
      .getElementById('profile-form')
      ?.dispatchEvent(new Event('submit', { bubbles: true }));
    document
      .getElementById('plain-form')
      ?.dispatchEvent(new Event('submit', { bubbles: true }));

    const breadcrumbs = getBreadcrumbs();

    expect(breadcrumbs).toHaveLength(4);
    expect(breadcrumbs[0]).toMatchObject({
      type: 'click',
      target: 'button[data-testid="save-changes-btn"]',
    });
    expect(breadcrumbs[1]).toMatchObject({
      type: 'click',
      target: 'link',
    });
    expect(breadcrumbs[2]).toMatchObject({
      type: 'submit',
      target: 'form[data-testid="profile-form"]',
    });
    expect(breadcrumbs[3]).toMatchObject({
      type: 'submit',
      target: 'form',
    });

    const serialized = JSON.stringify(breadcrumbs);
    expect(serialized).not.toContain('Nguyen Van An');
    expect(serialized).not.toContain('an@school.edu');
    expect(serialized).not.toContain('student@school.edu');
    expect(serialized).not.toContain('Secret Profile Form');
    expect(serialized).not.toContain('Another Raw Name');
    expect(serialized).not.toContain('token=secret');
  });

  it('parameterizes navigation routes, strips query/hash, scrubs PII/tokens, and resets the page-load timer', async () => {
    const { addBreadcrumb, addNavigationBreadcrumb, getBreadcrumbs } =
      await loadBreadcrumbModule();

    const fakeJwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1MSJ9.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';

    vi.advanceTimersByTime(500);
    addNavigationBreadcrumb('/student-test/ABC123?token=secret123&email=kid@test.com#q3');

    vi.advanceTimersByTime(250);
    addBreadcrumb('click', 'Click Save for kid@test.com');
    addBreadcrumb('click', `Bearer ${fakeJwt}`);
    addBreadcrumb('click', 'button[data-testid="next-question"]');

    const breadcrumbs = getBreadcrumbs();

    expect(breadcrumbs[0]).toMatchObject({
      type: 'navigation',
      target: '/student-test/:id',
      timeSincePageLoad: 500,
    });
    expect(breadcrumbs[1]).toMatchObject({
      type: 'click',
      target: 'element',
      timeSincePageLoad: 250,
    });
    expect(breadcrumbs[2]).toMatchObject({
      type: 'click',
      target: 'element',
    });
    expect(breadcrumbs[3]).toMatchObject({
      type: 'click',
      target: 'button[data-testid="next-question"]',
    });
  });
});
