// [MEMBER 1] Slope + Wind Fire Spread & Canyon Trap Detector
// TODO: Expand fire faster uphill (target.elevation > origin.elevation) and downwind.
// TODO: Flag steep unburned gully cells ahead of the fire as isTrap = true.

export function simulateFire(grid, fireOrigin, windDeg = 0, windSpeed = 15, minutes = 30) {
  // Return a cloned/updated 40x40 grid with updated fireRisk (0..1) and isTrap (boolean)
  return grid;
}
