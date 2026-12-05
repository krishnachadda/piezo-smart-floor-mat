export type Sensor = {
  id: string;
  zone: number;
  number: number;
  gridRow: number;
  gridColumn: number;
  pressed: boolean;
  rawValue: number;
  calibratedValue: number;
  pressureIntensity: number;
  lastChanged: string | null;
};

export type FootPattern = "single" | "both" | "rotated" | "partial";
export type OccupancyMatrix = (0 | 1)[][];

export type ContactCluster = {
  id: string;
  sensors: Sensor[];
  zoneIds: number[];
  centerRow: number;
  centerColumn: number;
  intensity: number;
};

export function applyBinaryMatrix(
  sensors: Sensor[],
  matrix: OccupancyMatrix,
  timestamp: string,
): Sensor[] {
  return sensors.map((sensor) => {
    const pressed = matrix[sensor.gridRow][sensor.gridColumn] === 1;
    return {
      ...sensor,
      pressed,
      rawValue: Number(pressed),
      calibratedValue: Number(pressed),
      pressureIntensity: Number(pressed),
      lastChanged: pressed === sensor.pressed ? sensor.lastChanged : timestamp,
    };
  });
}

export const footPatterns: { value: FootPattern; label: string }[] = [
  { value: "single", label: "Single foot" },
  { value: "both", label: "Both feet" },
  { value: "rotated", label: "Rotated contact" },
  { value: "partial", label: "Partial contact" },
];

const patternCells: Record<FootPattern, [number, number][]> = {
  single: [[0, 2], [1, 1], [1, 2], [1, 3], [2, 2]],
  both: [
    [0, 1], [1, 0], [1, 1], [1, 2], [2, 1],
    [0, 6], [1, 5], [1, 6], [1, 7], [2, 6],
  ],
  rotated: [[1, 1], [1, 2], [2, 2], [2, 3], [3, 3]],
  partial: [[4, 7], [4, 8], [5, 8]],
};

export function createFootprintPattern(
  sensors: Sensor[],
  pattern: FootPattern,
  timestamp: string,
): Sensor[] {
  const cells = patternCells[pattern];
  const selectedCells = new Set(cells.map(([row, column]) => `${row}:${column}`));
  const centerRow = cells.reduce((sum, [row]) => sum + row, 0) / cells.length;
  const centerColumn = cells.reduce((sum, [, column]) => sum + column, 0) / cells.length;
  const maxDistance = Math.max(
    ...cells.map(([row, column]) => Math.hypot(row - centerRow, column - centerColumn)),
    1,
  );

  return sensors.map((sensor) => {
    const key = `${sensor.gridRow}:${sensor.gridColumn}`;
    if (!selectedCells.has(key)) {
      return {
        ...sensor,
        pressed: false,
        rawValue: 120,
        calibratedValue: 0,
        pressureIntensity: 0,
        lastChanged: timestamp,
      };
    }

    const distance = Math.hypot(
      sensor.gridRow - centerRow,
      sensor.gridColumn - centerColumn,
    );
    const pressureIntensity = 0.62 + (1 - distance / maxDistance) * 0.32;
    const calibratedValue = Math.round(pressureIntensity * 1000);
    return {
      ...sensor,
      pressed: true,
      rawValue: 120 + calibratedValue,
      calibratedValue,
      pressureIntensity,
      lastChanged: timestamp,
    };
  });
}

export function findContactClusters(sensors: Sensor[]): ContactCluster[] {
  const activeByPosition = new Map(
    sensors
      .filter((sensor) => sensor.pressed)
      .map((sensor) => [`${sensor.gridRow}:${sensor.gridColumn}`, sensor]),
  );
  const visited = new Set<string>();
  const clusters: ContactCluster[] = [];

  for (const [position, sensor] of activeByPosition) {
    if (visited.has(position)) continue;

    const queue = [sensor];
    const component: Sensor[] = [];
    visited.add(position);

    while (queue.length > 0) {
      const current = queue.shift()!;
      component.push(current);
      const neighbors = [
        [current.gridRow - 1, current.gridColumn],
        [current.gridRow + 1, current.gridColumn],
        [current.gridRow, current.gridColumn - 1],
        [current.gridRow, current.gridColumn + 1],
      ];

      for (const [row, column] of neighbors) {
        const key = `${row}:${column}`;
        const neighbor = activeByPosition.get(key);
        if (neighbor && !visited.has(key)) {
          visited.add(key);
          queue.push(neighbor);
        }
      }
    }

    clusters.push({
      id: `CONTACT-${String(clusters.length + 1).padStart(2, "0")}`,
      sensors: component,
      zoneIds: [...new Set(component.map((item) => item.zone))].sort(),
      centerRow: component.reduce((sum, item) => sum + item.gridRow, 0) / component.length,
      centerColumn: component.reduce((sum, item) => sum + item.gridColumn, 0) / component.length,
      intensity: component.reduce((sum, item) => sum + item.pressureIntensity, 0) / component.length,
    });
  }

  return clusters;
}
