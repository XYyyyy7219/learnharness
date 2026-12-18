export const READING_KEY: "lh:reading-positions";
export const MAX_POSITIONS: number;
export type ReadingPosition = { key: string; offset: number };
export function validPosition(chat: string, key: string, offset: number): boolean;
export function readPositions(raw: unknown): Map<string, ReadingPosition> | undefined;
export function writePositions(positions: ReadonlyMap<string, ReadingPosition>): string;
