import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import i18n from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import de from '../src/i18n/locales/de.json';
import en from '../src/i18n/locales/en.json';
import es from '../src/i18n/locales/es.json';
import fr from '../src/i18n/locales/fr.json';
import { DatingGlossaryWidget } from '../src/components/DatingGlossaryWidget';

const testI18n = i18n.createInstance();
testI18n.use(initReactI18next).init({
  resources: {
    de: { translation: de },
    en: { translation: en },
    es: { translation: es },
    fr: { translation: fr },
  },
  lng: 'de',
  fallbackLng: 'de',
  interpolation: { escapeValue: false },
});

describe('DatingGlossaryWidget i18n (#47)', () => {
  beforeEach(async () => {
    await testI18n.changeLanguage('de');
  });

  it('renders localized UI and definitions across de, en, es, and fr without hardcoded German leakage', async () => {
    const { rerender } = render(
      <I18nextProvider i18n={testI18n}>
        <DatingGlossaryWidget />
      </I18nextProvider>
    );

    expect(screen.getByLabelText(de.glossary.searchLabel)).toBeInTheDocument();
    fireEvent.click(screen.getByText(de.glossary.terms.ghosting.term));
    expect(screen.getByText(de.glossary.terms.ghosting.definition)).toBeInTheDocument();

    for (const [lang, catalog] of [
      ['en', en],
      ['es', es],
      ['fr', fr],
    ] as const) {
      await testI18n.changeLanguage(lang);
      rerender(
        <I18nextProvider i18n={testI18n}>
          <DatingGlossaryWidget />
        </I18nextProvider>
      );

      expect(screen.getByLabelText(catalog.glossary.searchLabel)).toBeInTheDocument();
      expect(screen.getByText(catalog.glossary.terms.ghosting.definition)).toBeInTheDocument();
      expect(screen.queryByText(/Glossar durchsuchen/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/Keine Begriffe gefunden/i)).not.toBeInTheDocument();
    }
  });

  it('interpolates searchTerm in empty-state messages', async () => {
    await testI18n.changeLanguage('fr');
    render(
      <I18nextProvider i18n={testI18n}>
        <DatingGlossaryWidget />
      </I18nextProvider>
    );

    const input = screen.getByLabelText(fr.glossary.searchLabel);
    fireEvent.change(input, { target: { value: 'zzzz-unmatched' } });
    expect(screen.getByText('Aucun terme trouv\u00e9 pour "zzzz-unmatched"')).toBeInTheDocument();
  });
});