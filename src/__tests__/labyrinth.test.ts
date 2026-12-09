import { describe, expect, it } from 'vitest';
import {
  generateLabyrinthFloor,
  isLabyrinthFloorSolvableWithoutKeys,
} from '../modules/labyrinth/LabyrinthGenerator';

describe('LabyrinthGenerator Roguelike Graph Integrity', () => {
  it('generates deadlock-free solvable dungeon graphs across 6 different seeds and all 3 floors', () => {
    const seeds = [101, 2026, 77777, 123456, 987654, 424242];
    for (const seed of seeds) {
      for (let floor = 1; floor <= 3; floor++) {
        const nodes = generateLabyrinthFloor(seed, floor);
        expect(nodes.length).toBeGreaterThanOrEqual(11);
        expect(isLabyrinthFloorSolvableWithoutKeys(nodes)).toBe(true);
      }
    }
  });
});
