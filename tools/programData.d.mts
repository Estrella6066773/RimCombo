export function programRoot(): string
export function programDataDir(): string
export function programDataFile(fileName: string): string
export function ensureProgramDataDir(): void
export function readJsonFile(filePath: string): unknown
export function writeJsonFile(filePath: string, value: unknown): void
