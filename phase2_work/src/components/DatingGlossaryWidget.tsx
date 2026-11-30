import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Search, ChevronDown, BookOpen, ShieldAlert } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

const GLOSSARY_TERM_KEYS = [
  'ghosting',
  'loveBombing',
  'benching',
  'breadcrumbing',
  'situationship',
  'orbiting',
  'gaslighting',
  'klartext',
  'redVsPinkFlags',
  'cuffingSeason',
  'softLaunching',
  'dryTexting',
  'haunting',
  'catfishing',
  'greenFlags',
] as const;

type GlossaryTermKey = (typeof GLOSSARY_TERM_KEYS)[number];

interface GlossaryEntry {
  key: GlossaryTermKey;
  term: string;
  definition: string;
  category: string;
  isRedFlag: boolean;
}

export function DatingGlossaryWidget() {
  const { t, i18n } = useTranslation();
  const [searchTerm, setSearchTerm] = useState('');
  const [expandedTerm, setExpandedTerm] = useState<string | null>(null);

  const glossaryEntries = useMemo<GlossaryEntry[]>(() => {
    return GLOSSARY_TERM_KEYS.map((key) => ({
      key,
      term: t(`glossary.terms.${key}.term`),
      definition: t(`glossary.terms.${key}.definition`),
      category: t(`glossary.terms.${key}.category`),
      isRedFlag: t(`glossary.terms.${key}.isRedFlag`) === 'true',
    }));
  }, [t, i18n.resolvedLanguage, i18n.language]);

  const filteredTerms = useMemo(() => {
    const normalizedQuery = searchTerm.trim().toLowerCase();
    const locale = i18n.resolvedLanguage || i18n.language || 'de';

    return glossaryEntries
      .filter((item) => {
        if (!normalizedQuery) return true;
        return (
          item.term.toLowerCase().includes(normalizedQuery) ||
          item.definition.toLowerCase().includes(normalizedQuery) ||
          item.category.toLowerCase().includes(normalizedQuery)
        );
      })
      .sort((a, b) => a.term.localeCompare(b.term, locale));
  }, [glossaryEntries, searchTerm, i18n.resolvedLanguage, i18n.language]);

  const toggleTerm = (termKey: string) => {
    setExpandedTerm((prev) => (prev === termKey ? null : termKey));
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="relative">
        <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3">
          <Search size={18} className="text-stone-400" />
        </div>
        <input
          type="text"
          aria-label={t('glossary.searchLabel')}
          placeholder={t('glossary.searchPlaceholder')}
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          className="w-full rounded-xl border border-stone-200 bg-white py-3 pr-4 pl-10 text-sm transition-all focus:border-transparent focus:ring-2 focus:ring-brand focus:outline-none dark:border-stone-700 dark:bg-stone-800 dark:text-white dark:focus:ring-brand-light"
        />
      </div>

      <div className="space-y-3">
        {filteredTerms.length > 0 ? (
          filteredTerms.map((item) => {
            const isExpanded = expandedTerm === item.key;
            return (
              <div
                key={item.key}
                className={`overflow-hidden rounded-2xl border bg-white transition-all duration-300 dark:bg-stone-800 ${
                  isExpanded
                    ? 'border-brand/30 shadow-md dark:border-brand-light/30'
                    : 'border-stone-100 shadow-sm dark:border-stone-700'
                }`}
              >
                <button
                  type="button"
                  onClick={() => toggleTerm(item.key)}
                  aria-expanded={isExpanded}
                  className="flex w-full items-center justify-between px-5 py-4 text-left focus:outline-none"
                >
                  <div className="flex items-center gap-3">
                    <div
                      className={`rounded-lg p-2 ${
                        item.isRedFlag
                          ? 'bg-rose-50 text-rose-500 dark:bg-rose-900/20'
                          : 'bg-brand/10 text-brand dark:bg-brand-light/10 dark:text-brand-light'
                      }`}
                    >
                      {item.isRedFlag ? <ShieldAlert size={18} /> : <BookOpen size={18} />}
                    </div>
                    <div>
                      <h4
                        className={`text-base font-medium transition-colors ${
                          isExpanded
                            ? 'text-brand dark:text-brand-light'
                            : 'text-stone-900 dark:text-stone-100'
                        }`}
                      >
                        {item.term}
                      </h4>
                      <span className="text-[10px] font-bold tracking-wider text-stone-400 uppercase">
                        {item.category}
                      </span>
                    </div>
                  </div>
                  <div
                    className={`text-stone-400 transition-transform duration-300 ${
                      isExpanded ? 'rotate-180 text-brand dark:text-brand-light' : ''
                    }`}
                  >
                    <ChevronDown size={20} />
                  </div>
                </button>

                <AnimatePresence>
                  {isExpanded && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.3, ease: 'easeInOut' }}
                      className="overflow-hidden"
                    >
                      <div className="mt-2 border-t border-stone-100 px-5 pt-1 pb-5 text-sm leading-relaxed text-stone-600 dark:border-stone-700 dark:text-stone-400">
                        <div className="pt-3">{item.definition}</div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })
        ) : (
          <div className="py-8 text-center text-stone-500">
            {t('glossary.noResults', { searchTerm })}
          </div>
        )}
      </div>
    </div>
  );
}