import { BeiSicht } from './BeiSicht';
import { SmartVorschlaegeWidget } from './SmartVorschlaegeWidget';
import { WeeklyMoodSummaryWidget } from './WeeklyMoodSummaryWidget';
import { SafeDatePlannerWidget } from './SafeDatePlannerWidget';
import { NextDateCountdownWidget } from './NextDateCountdownWidget';
import { PreDateChecklistWidget } from './PreDateChecklistWidget';
import { ReflectionLogWidget } from './ReflectionLogWidget';
import { KlarCompassWidget } from './KlarCompassWidget';
import { DatingJournalWidget } from './DatingJournalWidget';
import { DailyIcebreakerWidget } from './DailyIcebreakerWidget';
import { SmartDatePlannerWidget } from './SmartDatePlannerWidget';
import { DateInspirationTab } from './DateInspirationTab';

interface DashboardInspirationContentProps {
  userInterests: string[];
  uniqueVerbindungenInterests: string[];
  filterLocation: string | null;
  userCoords: { lat: number; lng: number } | null;
}

export function DashboardInspirationContent({
  userInterests,
  uniqueVerbindungenInterests,
  filterLocation,
  userCoords,
}: DashboardInspirationContentProps) {
  return (
    <div className="flex flex-col gap-4">
      <BeiSicht>
        <SmartVorschlaegeWidget />
      </BeiSicht>
      <BeiSicht>
        <WeeklyMoodSummaryWidget />
      </BeiSicht>
      <BeiSicht>
        <SafeDatePlannerWidget />
      </BeiSicht>
      <BeiSicht>
        <NextDateCountdownWidget />
      </BeiSicht>
      <BeiSicht>
        <PreDateChecklistWidget />
      </BeiSicht>
      <BeiSicht>
        <ReflectionLogWidget />
      </BeiSicht>
      <KlarCompassWidget userInterests={userInterests} />
      <DatingJournalWidget userInterests={userInterests} />
      <DailyIcebreakerWidget
        userInterests={userInterests}
        matchesInterests={uniqueVerbindungenInterests}
      />
      <SmartDatePlannerWidget location={filterLocation} />
      <BeiSicht>
        <DateInspirationTab
          userInterests={userInterests}
          userCoords={userCoords}
        />
      </BeiSicht>
    </div>
  );
}

export default DashboardInspirationContent;
