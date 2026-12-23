export interface ProgramSettings {
  uiLanguage: '简体中文' | 'English'
  developerMode: boolean
  modImageMode: 'icon' | 'preview-fill' | 'preview'
  comboIconRows: number
}

export const PROGRAM_SETTINGS_FORMAT: 'rimcombo.program-settings'
export const PROGRAM_SETTINGS_FORMAT_VERSION: 1
export const WORKSHOP_DRAFTS_FORMAT: 'rimcombo.workshop-drafts'
export const WORKSHOP_DRAFTS_FORMAT_VERSION: 1
export function readProgramSettings(): ProgramSettings | null
export function writeProgramSettings(settings: unknown): ProgramSettings
export function readWorkshopDrafts(): Record<string, unknown> | null
export function writeWorkshopDrafts(drafts: unknown): Record<string, unknown>
export function readProgramDataBundle(): {
  dataDir: string
  settings: ProgramSettings | null
  workshopDrafts: Record<string, unknown> | null
}
