import React, { useState } from 'react';

import TacticalMap from './TacticalMap.jsx';
import { IncidentInspector, sectorTitle } from './ShellChrome.jsx';

export default function CommandTwinView({
  mapProps,
  plan,
  agents,
  tick,
  selectedSquadId = '',
  onSelectSquad,
  minutes,
  onMinutesChange,
  windSpeed,
  onWindSpeedChange,
  windDeg,
  onWindDegChange,
  interactionMode,
  onInteractionModeChange,
  weather,
  offlineSyncStatus = null,
}) {
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false);

  const squads = plan?.squads || [];
  const activeSquad =
    squads.find((squad) => squad.squadId === selectedSquadId) || squads[0] || null;
  const sectorName = sectorTitle(activeSquad?.sector || squads[0]?.sector);

  return (
    <section
      className={`view-enter twin-view vn-workspace ${
        inspectorCollapsed ? 'vn-workspace--collapsed' : ''
      }`}
      aria-label="AI Command Twin"
    >
      <div className="vn-map-stage">
        <TacticalMap
          {...mapProps}
          tacticalChrome
          interactionMode={interactionMode}
          onInteractionModeChange={onInteractionModeChange}
        />
      </div>

      <IncidentInspector
        plan={plan}
        agents={agents}
        tick={tick}
        sectorName={sectorName}
        selectedSquadId={selectedSquadId}
        onSelectSquad={onSelectSquad}
        windSpeed={windSpeed}
        windDeg={windDeg}
        onWindSpeedChange={onWindSpeedChange}
        onWindDegChange={onWindDegChange}
        minutes={minutes}
        onMinutesChange={onMinutesChange}
        weather={weather}
        offlineSyncStatus={offlineSyncStatus}
        collapsed={inspectorCollapsed}
        onToggleCollapse={() => setInspectorCollapsed((value) => !value)}
      />
    </section>
  );
}
