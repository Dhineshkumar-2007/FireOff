import { createNilgiriGrid } from '../src/data/nilgiriGrid.js';
import { simulateFireAI } from '../src/engine/firePhysics.js';
import { runAiOptimizer } from '../src/ai/resourceOptimizer.js';
import { runAutonomousAgents } from '../src/ai/autonomousAgents.js';
import { getFireModelInfo } from '../src/ai/fireSpreadModel.js';

const base = createNilgiriGrid();
const origin = { x: 20, y: 28 };
const current = simulateFireAI(base, origin, 0, 25, 45);
const predicted = simulateFireAI(base, origin, 0, 25, 60);

const plan = runAiOptimizer(predicted.grid, predicted.heatmap, 3, 2, {
  fireOrigin: origin,
  runId: 1,
});

const agents = runAutonomousAgents({
  grid: current.grid,
  fireHeatmap: current.heatmap,
  squads: plan.squads,
  windDeg: 0,
  windSpeed: 25,
  fogMode: true,
  minutesAhead: 15,
  steps: 10,
});

console.log('model:', getFireModelInfo().source, getFireModelInfo().confidence);
console.log('inference ms:', current.modelTelemetry.inferenceMs);
console.log('NSGA-II generations:', plan.ai.generations, '| best loss:', plan.ai.bestLoss);
console.log('convergence samples:', plan.ai.convergence.length, '| Pareto front:', plan.ai.paretoFrontSize);
console.log('hectares saved:', plan.ai.hectaresSaved, '| containment:', `${plan.containmentPercent}%`);
console.log('fireline:', plan.fireline.length, '| anchored:', plan.barrierAnchoredCells);
console.log('drones:', agents.drones.length, '| avg info gain:', agents.summary.avgInfoGain);
console.log('squad risks:', agents.squadRisks.map((s) => `${s.squadId}:${s.level}:${s.risk}`));
console.log('fog sectors:', agents.fogSectors.length);

const required = [plan.fireline.length > 0, plan.ai.convergence.length === 40, agents.drones.length === 3];
if (!required.every(Boolean)) throw new Error('AI stack sanity check failed');
console.log('ALL AI CHECKS PASSED');
