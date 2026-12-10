import { describe, expect, it } from 'vitest';
import { createRequestI18n } from './config';

describe('request-scoped translation instances', () => {
  it('does not leak language changes between concurrent render contexts', async () => {
    const first = createRequestI18n('de');
    const second = createRequestI18n('en');
    await first.changeLanguage('fr');
    expect(first.t('settings.language')).toBe('Langue');
    expect(second.t('settings.language')).toBe('Language');
  });

  it('uses the German catalog as the single runtime fallback', () => {
    const instance = createRequestI18n('en');
    expect(instance.options.fallbackLng).toEqual(['de']);
    expect(instance.t('settings.language')).toBe('Language');
  });

  it('does not silently accept an inline default value for migrated UI strings', () => {
    const instance = createRequestI18n('en');
    expect(instance.t('settings.language', { defaultValue: 'SHOULD_NOT_BE_USED' })).toBe('Language');
  });
});

describe('core journey translations', () => {
  it.each(['de', 'en', 'es', 'fr'] as const)('resolves core journey UI keys in %s', language => {
    const instance = createRequestI18n(language);
    const keys = ['accessibility.mainContent', 'accessibility.profileSections', 'consentCenter.title', 'consentCenter.actions.grant', 'consentCenter.messages.failed', 'datePrep.title', 'datePrep.close', 'theme.switchToDark', 'profileTabs.settings', 'app.offline.title', 'privacy.dialogTitle', 'privacy.pauseMenu', 'profileSafety.signOut', 'profileSafety.signOutConfirmTitle', 'profileSafety.signOutConfirmDescription'] as const;
    for (const key of keys) {
      expect(instance.exists(key)).toBe(true);
      expect(instance.t(key)).not.toBe(key);
    }
  });
});


describe('profile flow translation coverage', () => {
  const keys = [
    'profileScreen.header.title', 'profileScreen.header.avatar',
    'profileScreen.name.missing', 'profileScreen.name.edit', 'profileScreen.name.label',
    'profileScreen.name.saved', 'profileScreen.name.saveFailed',
    'profileScreen.import.title', 'profileScreen.import.ariaLabel',
    'profileScreen.interests.title', 'profileScreen.interests.newLabel',
    'profileScreen.noGos.title', 'profileScreen.noGos.remove',
    'profileScreen.bio.title', 'profileScreen.bio.ariaLabel',
    'profileScreen.bio.coachFeedback', 'profileScreen.radar.title',
    'profileScreen.radar.compare', 'profileScreen.settings.categories',
    'profileScreen.settings.smartConnectionHints',
    'profileScreen.feedback.ratingLabel', 'profileScreen.feedback.suggestions',
    'profileScreen.theme.title', 'profileScreen.milestones.title',
    'profileCheck.heading', 'profileCheck.errors.profileIncomplete',
    'profileCheck.insight.empty', 'profileCheck.history.title',
    'profileCheck.closePdf',
    'profileScreen.ui.importTitle',
    'profileScreen.ui.optimizeTitle',
    'profileScreen.ui.icebreakersTitle',
    'profileScreen.ui.radarTutorial',
    'profileScreen.ui.filters.similarity',
    'profileScreen.ui.currentPlan',
    'profileScreen.ui.appearance.dark',
    'profileScreen.ui.smartConnectionNotificationsDescription',
    'profileScreen.ui.growthEmpty',
    'profileCheck.ui.analysisLoading',
    'profileCheck.ui.ready',
    'profileCheck.ui.trendGain',
    'profileCheck.ui.quickInsights',
    'profileCheck.ui.categories.languageStyle',
    'profileCheck.ui.categories.interestFocus',
    'profileCheck.ui.categories.icebreakerQuality',
    'profileCheck.ui.analysis',
    'profileCheck.ui.ready',
    'profileCheck.ui.quickInsights',
    'profileCheck.ui.optimizationFocus',
    'profileCheck.ui.whyScore',
    'profileCheck.ui.download'
  ] as const;

  it.each(['de', 'en', 'es', 'fr'] as const)('resolves profile UI keys and interpolations in %s', language => {
    const instance = createRequestI18n(language);
    for (const key of keys) {
      expect(instance.exists(key)).toBe(true);
      expect(instance.t(key)).not.toBe(key);
    }
    expect(instance.t('profileScreen.feedback.ratingLabel', { rating: 4 })).toContain('4');
    expect(instance.t('profileScreen.cache.local', { items: 'Bio' })).toContain('Bio');
    expect(instance.t('profileScreen.milestones.summary', { completed: 2, total: 6 })).toContain('2');
    expect(instance.t('profileCheck.ui.trendGain', { trend: 7 })).toContain('7');
  });
});

describe('age gate and language selector accessibility translations', () => {
  const keys = [
    'settings.languageSelectLabel',
    'ageGate.birthdateLabel',
    'ageGate.birthdateHint',
    'ageGate.dayLabel',
    'ageGate.monthLabel',
    'ageGate.yearLabel',
    'ageGate.errorMissing',
    'ageGate.errorDayInvalid',
    'ageGate.errorMonthInvalid',
    'ageGate.errorYearInvalid',
    'ageGate.errorCalendarDate',
    'ageGate.errorFutureOrInvalid',
    'ageGate.errorUnderage',
  ] as const;

  it.each(['de', 'en', 'es', 'fr'] as const)('resolves age gate and language switcher accessibility keys in %s', language => {
    const instance = createRequestI18n(language);
    for (const key of keys) {
      expect(instance.exists(key)).toBe(true);
      expect(instance.t(key)).not.toBe(key);
      expect(instance.t(key).trim().length).toBeGreaterThan(0);
    }
  });

  it('uses the required German helper text and language selector aria-label', () => {
    const de = createRequestI18n('de');
    expect(de.t('settings.languageSelectLabel')).toBe('Sprache wählen');
    expect(de.t('ageGate.birthdateHint')).toBe('Mindestalter: 18 Jahre. Beispiel: 15.04.1992');
    expect(de.t('ageGate.dayLabel')).toBe('Tag');
    expect(de.t('ageGate.monthLabel')).toBe('Monat');
    expect(de.t('ageGate.yearLabel')).toBe('Jahr');
  });
});

