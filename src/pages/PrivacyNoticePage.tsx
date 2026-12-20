import { Link } from 'react-router-dom';
import { ROUTES } from '../constants/routes';
import './PrivacyNoticePage.css';

export default function PrivacyNoticePage() {
  return (
    <main className="privacy-notice-page">
      <article className="privacy-notice-page__panel" aria-labelledby="privacy-notice-title">
        <p className="privacy-notice-page__eyebrow">LuyenTap</p>
        <h1 id="privacy-notice-title">Privacy Notice</h1>
        <p className="privacy-notice-page__lead">
          Some assigned homework may record limited assessment-integrity events to help teachers review interruptions and unusual input activity fairly.
        </p>

        <section aria-labelledby="privacy-recorded-title">
          <h2 id="privacy-recorded-title">What is recorded</h2>
          <p>Event times, away periods, paste, drop, and copy-out signals, plus coarse writing word-count checkpoints.</p>
        </section>

        <section aria-labelledby="privacy-not-recorded-title">
          <h2 id="privacy-not-recorded-title">What is not recorded</h2>
          <p>Keystrokes, draft text, answers, screen images, camera or microphone data are not collected by this feature.</p>
        </section>

        <section aria-labelledby="privacy-access-title">
          <h2 id="privacy-access-title">Who can see it</h2>
          <p>Integrity reports are restricted to the teacher responsible for the assigned homework and authorised administrators.</p>
        </section>

        <section aria-labelledby="privacy-retention-title">
          <h2 id="privacy-retention-title">How long it is kept</h2>
          <p>Detailed event timelines are retained for up to 90 days and then removed under the operational retention schedule. Compact homework integrity summaries remain attached to the teacher's assignment record until the assignment is removed or the account is hard-deleted.</p>
        </section>

        <p className="privacy-notice-page__footer">
          Questions about this notice can be directed to the LuyenTap administrator.
        </p>
        <Link className="privacy-notice-page__back" to={ROUTES.LOGIN_PAGE}>Back to sign in</Link>
      </article>
    </main>
  );
}
