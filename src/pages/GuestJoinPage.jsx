import React from 'react';
import { Link } from 'react-router-dom';
import { ROUTES } from '../constants/routes';

const GuestJoinPage = () => (
  <main
    style={{
      minHeight: '100vh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '2rem',
      background: '#FAF8F3',
      color: '#333C32',
    }}
  >
    <section
      role="status"
      aria-live="polite"
      style={{
        width: '100%',
        maxWidth: '460px',
        padding: '2rem',
        borderRadius: '12px',
        background: '#FFFDF7',
        border: '1px solid #E1DBCF',
        textAlign: 'center',
      }}
    >
      <h1
        style={{
          margin: 0,
          fontSize: '1.5rem',
          fontWeight: 600,
          color: '#3F523A',
        }}
      >
        Live Guest Join Unavailable
      </h1>
      <p
        style={{
          margin: '0.85rem 0 1.5rem',
          color: '#656056',
          lineHeight: 1.6,
          fontSize: '0.95rem',
        }}
      >
        Live guest sessions are currently paused. Sign in with your student account to access classes, homework, and practice materials.
      </p>
      <Link
        to={ROUTES.LOGIN_PAGE}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: '44px',
          minWidth: '140px',
          padding: '0 1.25rem',
          borderRadius: '8px',
          background: '#4C6547',
          color: '#FFFDF7',
          textDecoration: 'none',
          fontWeight: 600,
          fontSize: '0.95rem',
        }}
      >
        Sign in
      </Link>
    </section>
  </main>
);

export default GuestJoinPage;
