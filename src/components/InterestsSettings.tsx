
const AVAILABLE_INTERESTS = ['Vegan', 'Oktoberfest', 'Kochen', 'Sport', 'Kultur', 'Reisen'] as const;

interface InterestsSettingsProps {
  selectedInterests: string[];
  onChange: (interests: string[]) => void;
}

export function InterestsSettings({ selectedInterests, onChange }: InterestsSettingsProps) {
  const toggleInterest = (interest: string) => {
    if (selectedInterests.includes(interest)) {
      onChange(selectedInterests.filter(i => i !== interest));
    } else {
      onChange([...selectedInterests, interest]);
    }
  };

  return (
    <div className="space-y-4 p-4 bg-white dark:bg-stone-800 rounded-lg shadow-sm border border-stone-200 dark:border-stone-700">
      <h3 className="text-lg font-semibold text-stone-800 dark:text-stone-100">Interessen & Präferenzen</h3>
      <p className="text-sm text-stone-500 dark:text-stone-400">Wähle deine Interessen aus, um passende Kontakte und saisonale Highlights zu finden.</p>
      
      <div className="flex flex-wrap gap-2 pt-2">
        {AVAILABLE_INTERESTS.map(interest => {
          const isSelected = selectedInterests.includes(interest);
          return (
            <button
              key={interest}
              type="button"
              aria-pressed={isSelected}
              onClick={() => toggleInterest(interest)}
              className={`px-4 py-2 rounded-full text-sm font-medium transition-colors ${
                isSelected 
                  ? 'bg-brand dark:bg-brand-light text-white dark:text-stone-900 shadow-sm' 
                  : 'bg-stone-100 dark:bg-stone-700 text-stone-700 dark:text-stone-200 hover:bg-stone-200 dark:hover:bg-stone-600'
              }`}
            >
              {interest === 'Oktoberfest' ? '🥨 Oktoberfest' : interest === 'Vegan' ? '🌱 Vegan' : interest}
            </button>
          );
        })}
      </div>
    </div>
  );
}
