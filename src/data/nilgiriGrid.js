// [MEMBER 1] Nilgiri 40x40 Terrain, Elevation & Fuel Dataset
// TODO: Generate a 40x40 2D array of cells:
// { x, y, elevation, fuel: "shola" | "eucalyptus" | "grassland" | "water" | "safe_exit", fireRisk: 0, isTrap: false }

export function createNilgiriGrid(size = 40) {
  const grid = [];
  for (let y = 0; y < size; y++) {
    const row = [];
    for (let x = 0; x < size; x++) {
      // Higher elevation toward y = 0 (ridge), lower toward y = 39 (valley)
      const baseElevation = 1900 + (size - y) * 10;
      row.push({
        x,
        y,
        elevation: baseElevation,
        fuel: x < 18 ? 'eucalyptus' : 'shola',
        fireRisk: 0,
        isTrap: false
      });
    }
    grid.push(row);
  }
  return grid;
}
