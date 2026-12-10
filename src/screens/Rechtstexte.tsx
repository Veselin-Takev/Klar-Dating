import { useParams, Link } from 'react-router';
import { BackNavigation } from '../components/BackNavigation';

const LEGAL_SECTIONS: Record<string, { title: string; paragraphs: string[] }> = {
  datenschutz: {
    title: 'Datenschutzerklärung',
    paragraphs: [
      'Der Schutz deiner persönlichen Daten ist ein zentraler Grundsatz von Klar. Wir verarbeiten personenbezogene Daten ausschließlich im Rahmen der Datenschutz-Grundverordnung (DSGVO) und des BDSG.',
      'Optionale Funktionen wie KI-Auswertungen, Fehlerberichte und Produktanalysen erfolgen ausschließlich auf Grundlage deiner freiwilligen, jederzeit widerrufbaren Einwilligung gemäß Art. 6 Abs. 1 lit. a bzw. Art. 9 Abs. 2 lit. a DSGVO.',
      'Du hast jederzeit das Recht auf Auskunft, Berichtigung, Löschung (Art. 17 DSGVO), Einschränkung der Verarbeitung sowie Datenübertragbarkeit in deinen Profileinstellungen.',
    ],
  },
  agb: {
    title: 'Allgemeine Geschäftsbedingungen (AGB)',
    paragraphs: [
      'Klar richtet sich ausschließlich an volljährige Personen ab 18 Jahren. Die Nutzung erfordert einen respektvollen und authentischen Umgang mit anderen Mitgliedern.',
      'Die Basisfunktionen sind kostenlos nutzbar. Optionale kostenpflichtige Erweiterungen (Klar Plus) können jederzeit transparent verwaltet und gemäß § 312k BGB gekündigt werden.',
    ],
  },
  impressum: {
    title: 'Impressum',
    paragraphs: [
      'Klar — Wertebasiertes Dating. Verantwortlich für die Inhalte gemäß § 5 DDG.',
      'Kontakt für rechtliche Anfragen, Datenschutz und Support erfolgt über die in den Vertrags- und Kontoeinstellungen hinterlegten Kontaktwege.',
    ],
  },
  widerruf: {
    title: 'Widerrufsbelehrung',
    paragraphs: [
      'Du hast das Recht, kostenpflichtige Verträge binnen vierzehn Tagen ohne Angabe von Gründen zu widerrufen.',
      'Zur Ausübung deines Widerrufsrechts kannst du den direkten Link zur Vertragskündigung bzw. zum Widerruf im Fußbereich der Anwendung nutzen.',
    ],
  },
};

export default function Rechtstexte() {
  const { art = 'datenschutz' } = useParams<{ art?: string }>();
  const key = art.toLowerCase();
  const content = LEGAL_SECTIONS[key] ?? LEGAL_SECTIONS.datenschutz;

  return (
    <main className="klar-page min-h-[calc(100dvh-var(--contract-links-height,0px))] px-4 sm:px-6 py-6 pb-24">
      <div className="max-w-2xl mx-auto space-y-6">
        <div className="flex items-center gap-3">
          <BackNavigation fallback="/" />
          <h1 className="text-2xl font-semibold text-ink">{content.title}</h1>
        </div>

        <nav aria-label="Rechtliche Dokumente" className="flex flex-wrap gap-2">
          {Object.entries(LEGAL_SECTIONS).map(([slug, sec]) => (
            <Link
              key={slug}
              to={`/rechtstexte/${slug}`}
              replace
              className={`px-3.5 py-2 rounded-xl text-sm font-medium border transition-colors ${
                slug === key || (!LEGAL_SECTIONS[key] && slug === 'datenschutz')
                  ? 'bg-accent text-on-accent border-accent'
                  : 'bg-surface text-ink border-line hover:border-line-ui'
              }`}
            >
              {sec.title}
            </Link>
          ))}
        </nav>

        <article className="klar-card p-6 space-y-4 klar-readable">
          {content.paragraphs.map((text, idx) => (
            <p key={idx} className="text-ink">
              {text}
            </p>
          ))}
        </article>
      </div>
    </main>
  );
}
