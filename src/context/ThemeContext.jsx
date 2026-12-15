import { createContext, useContext, useMemo, useState } from 'react';
import { AuroraThemeProvider } from '../components/theme/AuroraThemeProvider.jsx';

const ThemeContext = createContext(undefined);

export function ThemeProvider({ children }) {
  const [theme, setTheme] = useState('legacy');
  const [colorScheme] = useState('light'); // Always light mode

  const contextValue = useMemo(() => ({
    theme,
    template: theme,
    setTheme,
    colorScheme, // Always light mode
    setColorScheme: () => {}, // No-op since we don't change themes
    isAurora: theme === 'aurora',
    isLegacy: theme !== 'aurora'
  }), [theme, colorScheme]);

  const themedChildren = theme === 'aurora'
    ? (
      <AuroraThemeProvider>
        {children}
      </AuroraThemeProvider>
    )
    : children;

  return (
    <ThemeContext.Provider value={contextValue}>
      {themedChildren}
    </ThemeContext.Provider>
  );
}

export function useThemeContext() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useThemeContext must be used within a ThemeProvider');
  }
  return context;
}
