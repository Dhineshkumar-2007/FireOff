import { createNilgiriGrid } from '../src/data/nilgiriGrid.js';
import { simulateFire } from '../src/engine/firePhysics.js';
import {
  optimizeDeployment,
  createSquadPacket,
  refreshSquadAssignment,
} from '../src/engine/resourceOptimizer.js';

const base = createNilgiriGrid();
const origin = { x: 20, y: 28 };
const current = simulateFire(base, origin, 0, 25, 45);
const predicted = simulateFire(base, origin, 0, 25, 60);

const plan = optimizeDeployment(current, origin, {
  squadCount: 3,
  tankerCount: 2,
  predictedGrid: predicted,
});

console.log('fireline cells:', plan.fireline.length);
console.log('barrier anchored:', plan.barrierAnchoredCells);
console.log('manual cut cells:', plan.manualCutCells);
console.log('containment:', `${plan.containmentPercent}%`);
console.log('LCES compliant:', plan.lcesCompliant);
console.log('tankers:', plan.tankers.map((t) => `${t.name}@${t.x},${t.y}(${t.cell?.fuel})`));

console.table(
  plan.squads.map((s) => ({
    squad: s.squadId,
    sector: s.sector,
    task: s.task,
    cell: `${s.position.x},${s.position.y}`,
    fuel: s.targetCell?.fuel,
    escape: s.escapeStatus,
    bearing: Math.round(s.nextBearing),
    waterM: s.waterDistanceMeters,
    tankerM: s.tankerDistanceMeters,
    breach: s.lcesBreach,
    containment: `${s.containmentPercent}%`,
  })),
);

const packet = createSquadPacket(plan, 'Squad Alpha');
console.log('packet bytes:', JSON.stringify(packet).length);

const moved = refreshSquadAssignment(plan, 'Squad Alpha', { x: 18, y: 20 }, current);
const movedSquad = moved.squads.find((s) => s.squadId === 'Squad Alpha');
console.log('moved alpha route waypoints:', movedSquad.escapeRoute.length);
console.log('moved alpha bearing:', Math.round(movedSquad.nextBearing));
