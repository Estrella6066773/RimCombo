export interface LiveGameSnapshot {
  rootName: string
  version: string
  gameDir: string
  workshopDir: string
  modsConfigPath: string
  originalXml: string
  activeMods: string[]
  mods: Array<{
    id: string
    packageId: string
    name: string
    author: string
    description: string
    version: string
    source: string
    folderName: string | null
    workshopId: string | null
    resolved: boolean
    hasIcon: boolean
    hasPreview: boolean
    settings: Array<{
      key: string
      label: string
      kind: string
      defaultValue: string
      description?: string
    }>
    settingsSource: string
  }>
  installs: Array<{
    id: string
    platform: string
    path: string
    version: string
    exePath: string
  }>
  gameRunning: boolean
  counts: {
    activeMods: number
    resolvedMods: number
    unresolvedMods: number
    installedMods: number
  }
  warnings: string[]
}

export function findDefaultConfigDir(): string
export function buildConfigPackage(options: Record<string, unknown>): unknown
export function buildLiveGameSnapshot(options?: Record<string, unknown>): LiveGameSnapshot
export function writeLiveActiveMods(
  packageIds: string[],
  options?: Record<string, unknown>,
): { originalXml: string; activeMods: string[]; modsConfigPath: string }
export function findLiveModIcon(
  packageId: string,
  options?: Record<string, unknown>,
): { filePath: string; mime: string } | null
export function findLiveModPreview(
  packageId: string,
  options?: Record<string, unknown>,
): { filePath: string; mime: string } | null
export function findLiveModFolder(
  packageId: string,
  options?: Record<string, unknown>,
): string | null
export function openLiveModFolder(
  packageId: string,
  options?: Record<string, unknown>,
): { opened: boolean; folderPath: string }
export function listLiveInstalls(options?: Record<string, unknown>): LiveGameSnapshot['installs']
export function launchLiveGame(options?: Record<string, unknown> & { dryRun?: boolean; gameDir?: string }): {
  started: boolean
  alreadyRunning: boolean
  gameDir: string
  exePath: string
  pid?: number | null
}
export function writeLiveModSettings(
  changes: Array<{ packageId: string; key: string; value: string }>,
  options?: Record<string, unknown>,
): { written: string[] }
export function main(argv?: string[]): number
