import { Sun, Moon, MonitorSmartphone } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { hapticFeedback, HAPTIC_PATTERNS } from '../lib/haptics';
import { useTheme } from './ThemeProvider';

export function QuickThemeToggle() {
  const { t } = useTranslation();
  const { theme, setTheme } = useTheme();
  const systemIsDark =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
  const nextTheme: 'light' | 'dark' | 'system' =
    theme === 'light'
      ? 'dark'
      : theme === 'dark'
        ? (systemIsDark ? 'light' : 'system')
        : (systemIsDark ? 'light' : 'dark');
  const label =
    nextTheme === 'dark'
      ? t('theme.switchToDark')
      : nextTheme === 'light'
        ? t('theme.switchToLight')
        : t('theme.switchToSystem');
  const title = theme === 'light' ? t('theme.light') : theme === 'dark' ? t('theme.dark') : t('theme.system');
  const toggle = () => {
    hapticFeedback(HAPTIC_PATTERNS.LIGHT_TAP);
    setTheme(nextTheme);
  };
  return (
    <button type="button" onClick={toggle}
      className="relative p-2 min-h-11 min-w-11 flex items-center justify-center rounded-full text-stone-700 dark:text-stone-300 hover:bg-stone-200 dark:hover:bg-stone-800 transition-colors"
      aria-label={label} title={title}>
      {nextTheme === 'dark' && <Moon size={20} aria-hidden="true" />}
      {nextTheme === 'light' && <Sun size={20} aria-hidden="true" />}
      {nextTheme === 'system' && <MonitorSmartphone size={20} aria-hidden="true" />}
    </button>
  );
}