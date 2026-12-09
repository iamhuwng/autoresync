// Round 41 prototype QA: phone Library, Academic Record, result panel, Profile and Settings.
// Run from the repository root: node documentation/mockups/student-mobile-journeys-qa.cjs
const { chromium } = require('playwright');
const { pathToFileURL } = require('url');
const path = require('path');
const fs = require('fs');
const assert = require('assert');

(async () => {
  const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
  const out = 'documentation/mockups/student-mobile-journeys';
  fs.mkdirSync(out, { recursive: true });
  const url = pathToFileURL(path.resolve('documentation/mockups/student-mobile-everyday-review.html')).href;

  for (const width of [375, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 812 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
    const p = await context.newPage();
    const errors = [];
    const small = [];
    p.on('pageerror', e => errors.push(String(e)));

    const snap = async name => {
      await p.waitForTimeout(450);
      assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'page overflow ' + name);
      const bad = await p.evaluate(() => {
        const sheet = document.querySelector('#sheet[open]'), panel = document.querySelector('#panel[open]');
        const scope = sheet || panel || document;
        return [...scope.querySelectorAll('button,a,input,select,[role=button]')].filter(x => {
          if (!sheet && !panel && x.closest('dialog')) return false;
          const r = x.getBoundingClientRect();
          return r.width && r.height && r.bottom > 0 && r.top < innerHeight && getComputedStyle(x).visibility === 'visible'
            && !x.matches('.anno') && (r.width < 43.5 || r.height < 43.5);
        }).map(x => (x.textContent || x.getAttribute('aria-label') || x.id).trim().slice(0, 30) + ' ' + Math.round(x.getBoundingClientRect().width) + 'x' + Math.round(x.getBoundingClientRect().height));
      });
      if (bad.length) small.push(name + ': ' + bad.join(' | '));
      await p.screenshot({ path: `${out}/${name}-${width}.png` });
    };
    const hash = () => p.evaluate(() => location.hash);
    const panelOpen = () => p.evaluate(() => document.querySelector('#panel').open);
    const go = async h => { await p.evaluate(x => { location.hash = x; }, h); await p.waitForTimeout(120); };
    const closeSheet = () => p.locator('#sheet-close').click();

    // ── Home after the improvement pass ──
    await p.goto(url);
    await snap('home');
    assert.strictEqual(await p.locator('.attention-pyramid .attention-tile').count(), 3, 'pyramid unchanged');

    // ── Library: discovery, search, filters, preview, books ──
    await p.locator('#nav-trigger').click();
    await p.getByRole('navigation').getByRole('link', { name: 'Library' }).click();
    assert.strictEqual(await hash(), '#library');
    await snap('library');
    await p.locator('#lib-q').fill('le hoi');
    assert(await p.getByRole('button', { name: /Từ vựng Unit 5/ }).count(), 'diacritic-insensitive search');
    await p.locator('#lib-q').fill('cambridge');
    assert((await p.locator('#lib-count').textContent()).startsWith('4 results'));
    await snap('library-results');
    await p.locator('#lib-q').fill('');
    await p.getByRole('button', { name: 'Reading', exact: true }).click();
    await p.getByRole('button', { name: /^Filters/ }).click();
    await p.locator('#sheet input[name=ctx][value="Public library"]').check();
    assert.strictEqual((await p.locator('#lib-apply').textContent()).trim(), 'Show 2 results', 'live filter count');
    await snap('library-filters');
    await p.locator('#lib-apply').click();
    assert(await p.getByRole('button', { name: 'Remove filter: Public library' }).count());
    assert((await p.locator('#lib-count').textContent()).startsWith('2 results'));
    await p.getByRole('button', { name: /Cambridge 18 · Reading Test 2/ }).click();
    assert((await p.locator('#sheet-body').textContent()).includes('does not start a timer'));
    await snap('library-preview');
    await closeSheet();
    await p.locator('#lib-q').fill('zzz');
    assert((await p.locator('#lib-body').textContent()).includes('No results'));
    await snap('library-no-results');
    await p.getByRole('button', { name: 'Clear search' }).click();
    await p.getByRole('button', { name: 'Remove filter: Public library' }).click();
    await p.getByRole('button', { name: 'All', exact: true }).click();
    await p.getByRole('button', { name: /Listening · Unit 3/ }).first().click();
    assert(await p.getByRole('button', { name: 'Resume practice' }).count());
    await snap('library-resume');
    await p.getByRole('button', { name: 'Start again' }).click();
    assert((await p.locator('#sheet-title').textContent()).includes('Start again?'));
    await closeSheet();
    await p.evaluate(() => scrollTo(0, 260));
    await p.getByRole('link', { name: 'All books ›' }).click();
    assert.strictEqual(await hash(), '#books');
    assert.strictEqual(await p.locator('.book-grid .book').count(), 9);
    await snap('books');
    await p.locator('.book-grid .book').nth(3).click();
    await snap('book-preview');
    await closeSheet();
    await p.getByRole('link', { name: 'Library', exact: true }).click();
    await p.waitForTimeout(150);
    assert(await p.evaluate(() => scrollY) > 150, 'library scroll restored on return');

    // ── Academic Record: overview, period, lenses, history ──
    await go('record');
    await snap('record');
    await p.getByRole('button', { name: /^Period:/ }).click();
    await snap('record-period');
    await p.getByRole('button', { name: 'Last 3 months' }).click();
    assert((await p.locator('.totals').textContent()).includes('7'), 'period narrows totals');
    await p.getByRole('button', { name: /^Period:/ }).click();
    await p.getByRole('button', { name: 'All time' }).click();
    await p.getByRole('button', { name: 'IELTS', exact: true }).click();
    await snap('record-ielts');
    await p.getByRole('button', { name: /Listening · band/ }).click();
    assert.strictEqual(await p.locator('.joined .row-item').count(), 2);
    await p.getByRole('button', { name: 'More', exact: true }).click();
    await snap('record-more');
    await closeSheet();
    await p.getByRole('link', { name: 'View full history' }).click();
    assert.strictEqual(await hash(), '#history');
    await snap('history');
    await p.getByRole('button', { name: /^Filters/ }).click();
    await p.locator('#hf-track').selectOption('thcs');
    assert.strictEqual((await p.locator('#hist-apply').textContent()).trim(), 'Show 2 results');
    await snap('history-filters');
    await p.locator('#hist-apply').click();
    await p.getByRole('button', { name: 'Remove filter: THCS' }).click();

    // ── Result panel: Reading with grouped jump, attempts, back closes and restores position ──
    await p.evaluate(() => scrollTo(0, 120));
    const before = await p.evaluate(() => scrollY);
    await p.getByRole('link', { name: /Cambridge 18 · Reading Test 2/ }).click();
    await p.waitForTimeout(500);
    assert(await panelOpen(), 'panel opens');
    assert.strictEqual(await hash(), '#history?result=reading-3');
    assert((await p.locator('#rp-attempt').inputValue()) === '3', 'latest attempt by default');
    await snap('result-reading-overview');
    await p.locator('.amap-grid button[data-rp-q="8"]').click();
    assert(await p.locator('#rq-g7').evaluate(el => el.classList.contains('flash')), 'grouped Reading V2 jump highlights the group');
    assert(await p.locator('#rq-g7').evaluate(el => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }), 'grouped task in view');
    await snap('result-reading-review');
    await p.getByRole('button', { name: 'Incorrect only' }).click();
    assert.strictEqual(await p.locator('#rq-1').count(), 0, 'correct answers hidden');
    assert.strictEqual(await p.locator('#rq-9').count(), 1);
    await snap('result-reading-incorrect');
    await p.locator('#rp-attempt').selectOption('1');
    assert((await p.locator('.rp-attempt .score').textContent()).includes('5.5'), 'exact earlier attempt');
    assert.strictEqual(await hash(), '#history?result=reading-3&attempt=1');
    await p.goBack();
    await p.waitForTimeout(500);
    assert(!(await panelOpen()), 'back closes panel');
    assert.strictEqual(await hash(), '#history');
    assert(Math.abs(await p.evaluate(() => scrollY) - before) < 3, 'history position kept');

    // ── Listening: inline section audio, no autoplay ──
    await p.getByRole('link', { name: /Cambridge 18 · Listening Test 1/ }).click();
    await p.waitForTimeout(450);
    await p.getByRole('button', { name: 'Review', exact: true }).click();
    assert.strictEqual(await p.locator('.audio-play[aria-pressed=true]').count(), 0, 'no autoplay');
    await p.getByRole('button', { name: 'Play Section 1 recording' }).click();
    assert.strictEqual(await p.locator('.audio-play[aria-pressed=true]').count(), 1);
    await snap('result-listening');
    await p.locator('#rp-close').click();
    await p.waitForTimeout(400);
    assert(!(await panelOpen()));

    // ── THCS: 10-point scale ──
    await p.getByRole('link', { name: /English 8 · Unit 4/ }).click();
    await p.waitForTimeout(450);
    assert((await p.locator('.rp-summary').textContent()).includes('/ 10'));
    await snap('result-thcs');
    await p.keyboard.press('Escape');
    await p.waitForTimeout(400);
    assert(!(await panelOpen()), 'Escape closes panel');

    // ── Writing: phrase → comment sheet, comment → phrase ──
    await p.getByRole('link', { name: /Writing Test · Technology/ }).click();
    await p.waitForTimeout(450);
    await snap('result-writing-essay');
    await p.locator('.anno[data-anno="1"]').click();
    assert((await p.locator('#sheet-title').textContent()).includes('Comment 1 of 3'));
    await snap('result-writing-comment');
    await p.getByRole('button', { name: 'Next ›' }).click();
    assert((await p.locator('#sheet-title').textContent()).includes('Comment 2 of 3'));
    await closeSheet();
    assert(await panelOpen(), 'closing the comment keeps the result open');
    await p.getByRole('button', { name: 'Feedback', exact: true }).click();
    await snap('result-writing-feedback');
    await p.getByRole('button', { name: /^Comment 3, Coherence/ }).click();
    assert(await p.locator('.anno[data-anno="3"]').evaluate(el => el.classList.contains('flash')), 'comment locates its phrase');
    await snap('result-writing-located');
    await p.getByRole('button', { name: 'Scoring', exact: true }).click();
    await snap('result-writing-scoring');
    await p.locator('#rp-close').click();
    await p.waitForTimeout(400);

    // ── Pending and restricted states keep their rules ──
    await p.getByRole('link', { name: /Writing Task 2 · Environment/ }).click();
    await p.waitForTimeout(450);
    assert.strictEqual(await p.locator('[data-rp-tab]').count(), 0, 'pending: no feedback or scoring tabs');
    assert((await p.locator('#rp-body').textContent()).includes('Feedback appears when your teacher releases it'));
    await snap('result-writing-pending');
    await p.locator('#rp-close').click();
    await p.waitForTimeout(400);
    await p.getByRole('link', { name: /Mid-term Reading/ }).click();
    await p.waitForTimeout(450);
    assert.strictEqual(await p.locator('[data-rp-tab]').count(), 0, 'restricted: no review tab');
    assert.strictEqual(await p.locator('.amap').count(), 0, 'restricted: no answer map');
    await snap('result-restricted');
    await p.locator('#rp-close').click();
    await p.waitForTimeout(400);

    // ── Deep link straight to a result, then close ──
    await p.goto(url + '#record?result=thcs-2');
    await p.waitForTimeout(500);
    assert(await panelOpen(), 'deep link opens panel');
    await p.locator('#rp-close').click();
    await p.waitForTimeout(400);
    assert.strictEqual(await hash(), '#record');

    // ── Home → result → back returns Home ──
    await go('home');
    await p.locator('#search-trigger').click();
    await p.locator('#global-query').fill('Cambridge');
    await p.getByRole('link', { name: /Reading Test 2 result/ }).click();
    await p.waitForTimeout(500);
    assert(await panelOpen(), 'search opens the exact result');
    await p.locator('#rp-close').click();
    await p.waitForTimeout(400);

    // ── Profile and Settings from Avatar ──
    await p.locator('#personal-trigger').click();
    await p.getByRole('link', { name: /^Profile/ }).click();
    assert.strictEqual(await hash(), '#profile');
    await snap('profile');
    await p.getByRole('button', { name: /Learning goal/ }).click();
    await p.locator('#pf-value').fill('IELTS 7.5 by June 2027');
    await snap('profile-edit');
    await p.getByRole('button', { name: 'Save', exact: true }).click();
    assert.strictEqual(await hash(), '#profile', 'edit stays on the page');
    assert((await p.locator('#workspace').textContent()).includes('IELTS 7.5 by June 2027'));
    await p.getByRole('button', { name: 'Change avatar' }).click();
    await p.getByRole('button', { name: 'Apricot' }).click();
    await snap('profile-avatar');
    await p.getByRole('button', { name: 'Done', exact: true }).click();
    await p.locator('#personal-trigger').click();
    await p.getByRole('link', { name: /^Settings/ }).click();
    assert.strictEqual(await hash(), '#settings');
    await snap('settings');
    await p.getByRole('button', { name: 'Copy Student ID' }).click();
    assert((await p.locator('#announcement').textContent()).includes('copied'));
    await p.getByRole('switch').click();
    assert.strictEqual(await p.getByRole('switch').getAttribute('aria-checked'), 'false');
    assert(await p.locator('#set-lead').isDisabled());
    await p.getByRole('button', { name: /Delete account/ }).click();
    assert(await p.locator('#del-go').isDisabled(), 'deletion needs typed confirmation');
    await p.locator('#del-confirm').fill('DELETE');
    await snap('settings-delete');
    await p.locator('#del-go').click();
    assert((await p.locator('.banner').textContent()).includes('30 days remaining'));
    await snap('settings-deletion-scheduled');
    await p.getByRole('button', { name: 'Cancel deletion' }).click();
    assert.strictEqual(await p.locator('.banner').count(), 0);

    assert.deepStrictEqual(errors, []);
    if (small.length) console.log('Small controls', width, JSON.stringify(small, null, 1));
    console.log('PASS', width, 'library search/filter/preview/books/return, record lenses/period/history, reading grouped jump + attempts + back, listening, THCS, writing both directions, pending/restricted, deep link, profile edit, settings copy/reminders/deletion; no page errors');
    await context.close();
  }
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
