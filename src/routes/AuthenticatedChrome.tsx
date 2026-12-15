import React from 'react';
import RestoreBanner from '../components/RestoreBanner.tsx';

interface AuthenticatedChromeProps {
  children: React.ReactNode;
}

export default function AuthenticatedChrome({ children }: AuthenticatedChromeProps) {
  return (
    <>
      <RestoreBanner />
      {children}
    </>
  );
}
