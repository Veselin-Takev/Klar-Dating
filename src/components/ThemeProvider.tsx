import { klarStorage } from '../lib/userScopedStorage';
import { createContext, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { doc, getDoc, updateDoc } from 'firebase/firestore';
import { db, auth } from '../lib/firebase';
import { istGastKonto } from '../lib/gastGrenze';

type Theme = 'light' | 'dark' | 'system';

interface ThemeContextType {
  theme: Theme;
  setTheme: (theme: Theme) => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

const isTheme = (value: unknown): value is Theme => value === 'light' || value === 'dark' || value === 'system';

const getInitialTheme = (): Theme => {
  if (typeof window !== 'undefined') {
    const localTheme = klarStorage.getItem('klar_theme');
    if (isTheme(localTheme)) return localTheme;
  }
  return 'system';
};

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(getInitialTheme);

  const [userId, setUserId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    try {
      const unsubscribe = onAuthStateChanged(auth, (user) => {
        if (!active) return;
        if (user) {
          setUserId(user.uid);
          // Load user theme preference
          getDoc(doc(db, 'users', user.uid)).then((docSnap) => {
            if (!active) return;
            if (docSnap.exists() && docSnap.data().theme) {
              const storedTheme = docSnap.data().theme;
              if (isTheme(storedTheme)) setThemeState(storedTheme);
            }
          }).catch(() => {
            // Silently fall back to local theme preference
          });
        } else {
          setUserId(null);
          // Load local theme preference
          const localTheme = klarStorage.getItem('klar_theme');
          if (isTheme(localTheme)) setThemeState(localTheme);
        }
      });
      return () => {
        active = false;
        unsubscribe();
      };
    } catch {
      // Fall back to local theme preference until Firebase is ready
    }
    return () => {
      active = false;
    };
  }, []);

  const setTheme = async (newTheme: Theme) => {
    setThemeState(newTheme);
    klarStorage.setItem('klar_theme', newTheme);

    if (userId && !istGastKonto(auth.currentUser)) {
      try {
        await updateDoc(doc(db, 'users', userId), { theme: newTheme });
      } catch {
        // Local preference already persisted; ignore transient Firestore write failures
      }
    }
  };

  useEffect(() => {
    const root = window.document.documentElement;
    root.classList.remove('light', 'dark');

    if (theme === 'system') {
      const prefersDark =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-color-scheme: dark)').matches;
      root.classList.add(prefersDark ? 'dark' : 'light');
    } else {
      root.classList.add(theme);
    }
  }, [theme]);

  // Listen for system theme changes
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = () => {
      if (theme === 'system') {
        const root = window.document.documentElement;
        root.classList.remove('light', 'dark');
        root.classList.add(mediaQuery.matches ? 'dark' : 'light');
      }
    };

    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleChange);
      return () => mediaQuery.removeEventListener('change', handleChange);
    }
  }, [theme]);

  return (
    <ThemeContext.Provider value={{ theme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export const useTheme = () => {
  const context = useContext(ThemeContext);
  if (context === undefined) {
    return { theme: 'system', setTheme: () => undefined }; // Fallback
  }
  return context;
};
