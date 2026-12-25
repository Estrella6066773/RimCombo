// 模拟数据：原型不读取真实环世界目录，也不连接 Steam/GOG/创意工坊/git。
//
// 维护说明 · 联动
//   可用性测试和未接入本机配置时，App 用这里的模组、启动路径和初始组合铺演示界面。
//
// 维护说明 · 易错
//   演示组合的备注保持空白。卡片只在备注非空时显示这一行，复制组合才会写入「复制自」。

import { cloneLayout } from './modGroups'
import type {
  Combo,
  ConfigState,
  Install,
  ModInfo,
  Platform,
  PublishMeta,
} from './types'

export const PLATFORM_LABEL: Record<Platform, string> = {
  steam: 'Steam',
  gog: 'GOG',
  manual: '手动添加',
}

// 各模组的设置项优先读取本机 `Mods/` 目录里的语言 XML（Keyed/*.xml）与其中注释，
// 没有词条的再对照设置代码、XML 注释与 `Config/Mod_*.xml`：
// - Better Loading：Languages/ChineseSimplified/Keyed/BetterLoading.xml（含注释）+ Source/BetterLoadingSettings.cs
// - Pathfinding Framework：Languages/ChineseSimplified (简体中文)/Keyed/PF_Stats.xml + Source/PF_Settings.cs
// - Gravship Fleet Pro：Languages/ChineseSimplified/Keyed/GravshipFleetPro.xml（含注释）+ Source/GravshipFleetProMod.cs
// - Skipdoor Freight：Languages/ChineseSimplified (简体中文)/Keyed/SkipdoorFreight.xml + Source/SkipdoorFreightSettings.cs
// - Star System Demo：Languages/ChineseSimplified (简体中文)/Keyed/SSF_Demo.xml + Source/Page_ConfigureStarSystem.cs
// 其余模组没有 ModSettings，界面上仍保留设置区并说明原因。
const MOVEMENT_OPTIONS = [
  '跟随原版（不覆盖）',
  '陆生（terrestrial）',
  '游泳（swimming）',
  '水生（aquatic）',
  '两栖（amphibious）',
  '钻地（driller）',
  '挖掘（digger）',
  '飞行（flying）',
  '熔岩（magmatic）',
]

export const MODS: ModInfo[] = [
  {
    id: 'harmony',
    name: 'Harmony',
    author: 'brrainz',
    version: '2.4.2',
    description: '基础补丁库，许多模组的前置。',
    settings: [],
    settingsNote: '前置补丁库，没有面向玩家的模组设置。',
  },
  {
    id: 'hugslib',
    name: 'HugsLib',
    author: 'UnlimitedHugs',
    version: '11.0.1',
    description: '通用前置库，提供日志与设置框架。',
    settings: [],
    settingsNote: '前置库，没有面向玩家的模组设置。',
  },
  {
    id: 'betterloading',
    name: 'Better Loading',
    author: 'Estrella6066',
    version: '1.0.0',
    description: '装载界面显示机械族电量、记住分区排序，并改造任务穿梭机的装载与起飞。',
    settingsSource:
      'Languages/ChineseSimplified/Keyed/BetterLoading.xml · Source/BetterLoadingSettings.cs',
    settings: [
      {
        key: 'alwaysShowLoadingPanel',
        label: '任务穿梭机始终显示装载面板',
        kind: 'boolean',
        defaultValue: '开',
        description:
          '开启后，任务交给你装载的穿梭机会显示原版装载面板：能勾选人与货、查看载重条，也有装卸与取消按钮。',
      },
      {
        key: 'manualLaunchQuestShuttles',
        label: '任务穿梭机改为手动起飞',
        kind: 'boolean',
        defaultValue: '开',
        description:
          '开启后，穿梭机不会因任务要的殖民者都进舱而自动飞走，而是等玩家点「起飞」；关闭后恢复原版行为。',
      },
      {
        key: 'enforceMassLimit',
        label: '按载重限制拦货',
        kind: 'boolean',
        defaultValue: '开',
        description:
          '关闭后，装载界面不再因为超载而拒绝装载；载重条仍显示实际质量，但上限视为无限。',
      },
      {
        key: 'enforcePassengerLimit',
        label: '按人数限制拦人',
        kind: 'boolean',
        defaultValue: '开',
        description: '关闭后不再因为人数不对而拦人，下面四项单位是否计入的设置随之失效。',
      },
      {
        key: 'mechsCountTowardLimit',
        label: '机械族计入人数',
        kind: 'boolean',
        defaultValue: '关',
        description:
          '勾选后，玩家阵营的机械族会像殖民者一样占人数名额；不勾选则随行而不占名额（默认）。',
        showWhen: { key: 'enforcePassengerLimit', value: '开' },
        disabledHint: '人数限制已关闭，此项暂停生效',
      },
      {
        key: 'subhumansCountTowardLimit',
        label: '亚人计入人数',
        kind: 'boolean',
        defaultValue: '关',
        description:
          '勾选后，玩家阵营的亚人（食尸鬼系列）会像殖民者一样占人数名额；不勾选则随行而不占名额（默认）。',
        showWhen: { key: 'enforcePassengerLimit', value: '开' },
        disabledHint: '人数限制已关闭，此项暂停生效',
      },
      {
        key: 'slavesCountTowardLimit',
        label: '奴隶计入人数',
        kind: 'boolean',
        defaultValue: '开',
        description:
          '勾选后，奴隶与原版一致地占人数名额（默认）。取消勾选可以让他们随行而不占名额。',
        showWhen: { key: 'enforcePassengerLimit', value: '开' },
        disabledHint: '人数限制已关闭，此项暂停生效',
      },
      {
        key: 'prisonersCountTowardLimit',
        label: '囚犯计入人数',
        kind: 'boolean',
        defaultValue: '开',
        description:
          '勾选后，囚犯在去程时与原版一致地占人数名额（默认）；返程时装载的囚犯始终不占名额。',
        showWhen: { key: 'enforcePassengerLimit', value: '开' },
        disabledHint: '人数限制已关闭，此项暂停生效',
      },
    ],
  },
  {
    id: 'pathfinding',
    name: 'Pathfinding Framework',
    author: 'Estrella6066 community port',
    version: '1.7',
    description: '寻路框架，支持按种族覆盖移动方式。',
    settingsSource:
      'Languages/ChineseSimplified (简体中文)/Keyed/PF_Stats.xml · Source/PF_Settings.cs',
    settings: [
      {
        key: 'override.Human',
        label: '人类（Human）移动方式',
        kind: 'select',
        options: MOVEMENT_OPTIONS,
        defaultValue: '跟随原版（不覆盖）',
        description: '为特定种族强制指定移动方式，忽略其 XML 声明。',
      },
      {
        key: 'override.Muffalo',
        label: '牦牛（Muffalo）移动方式',
        kind: 'select',
        options: MOVEMENT_OPTIONS,
        defaultValue: '跟随原版（不覆盖）',
        description: '列表只显示挂了 MovementExtension 的种族，这里是示例项。',
      },
    ],
  },
  {
    id: 'tellme',
    name: 'TellMeInRimWorld',
    author: 'Estrella6066',
    version: '1.2.2',
    description: '把 AI 的完成提醒、选择题与任务进度送进存档信件栏。',
    settings: [],
    settingsNote: '没有 ModSettings：通信目录由外部 MCP 客户端配置，不在模组设置里调整。',
  },
  {
    id: 'gravship',
    name: 'Gravship Fleet Pro',
    author: 'Estrella6066',
    version: '2.2.11',
    description: '逆重舰队与远航增强：优化舰队起飞、地图保留与机械师操作。',
    settingsSource:
      'Languages/ChineseSimplified/Keyed/GravshipFleetPro.xml · Source/GravshipFleetProMod.cs',
    settings: [
      {
        key: 'showBulkWorkModeGizmo',
        label: '显示全组模式快切条',
        kind: 'boolean',
        defaultValue: '开',
        description:
          '打开后，机械师底栏的控制组左侧会出现一条纵向快切条，可把该机械师的全部分组一次设为工作、护卫、充电或休眠。',
      },
      {
        key: 'retainMapWhileAnotherEngineRemains',
        label: '还有其他逆重引擎时保留地图',
        kind: 'boolean',
        defaultValue: '开',
        description:
          '关闭后恢复原版行为：只要发射逆重飞船就弃置当前地图。启用 Vanilla Gravship Expanded 时不生效。',
      },
      {
        key: 'collapseDelayTicks',
        label: '起飞后延迟坍塌',
        kind: 'number',
        defaultValue: '60',
        min: 0,
        max: 600,
        step: 15,
        unit: 'tick',
        description:
          '厚岩顶生成后过多久坍塌（60 tick = 1 秒）。启用 Vanilla Gravship Expanded 时不生效。',
      },
    ],
  },
  {
    id: 'skipdoor',
    name: 'Skipdoor Freight',
    author: 'Estrella6066',
    version: '2.0.5',
    description: '更好的灵能折跃门：折跃门货运、同地图自动寻路与视觉声音开关。',
    settingsSource:
      'Languages/ChineseSimplified (简体中文)/Keyed/SkipdoorFreight.xml · Source/SkipdoorFreightSettings.cs',
    settings: [
      {
        key: 'muteSkipdoor',
        label: '禁用折跃门背景声音',
        kind: 'boolean',
        defaultValue: '关',
        description:
          '原版灵能拓展自带的关闭折跃门背景声音设置，本模组与它共用同一项；未启用灵能拓展时不显示。',
      },
      {
        key: 'disableTeleportSound',
        label: '禁用传送音效',
        kind: 'boolean',
        defaultValue: '关',
        description:
          '关掉穿过折跃门、以及送货时播放的传送音效；灵能跳越技能音效不受影响。',
      },
      {
        key: 'disableDistortion',
        label: '禁用空间波动动画',
        kind: 'boolean',
        defaultValue: '关',
        description: '不再绘制折跃门上的空间波动。门的图案和内部流光仍然保留。',
      },
    ],
  },
  {
    id: 'starsystem',
    name: 'Star System Demo',
    author: 'Estrella6066',
    version: '0.2.0',
    description: '恒星系框架演示；开局「恒星系」页面可配置随机行星数量与世界参数范围。',
    settingsSource:
      'Languages/ChineseSimplified (简体中文)/Keyed/SSF_Demo.xml · Source/Page_ConfigureStarSystem.cs（开局配置页，不是 ModSettings）',
    settings: [
      {
        key: 'spawnSun',
        label: '生成恒星标记',
        kind: 'boolean',
        defaultValue: '开',
        description: '在演示星系空间层放置不可前往的太阳图标。',
      },
      {
        key: 'randomPlanetCount.min',
        label: '随机行星数量 · 最少',
        kind: 'number',
        defaultValue: '1',
        min: 0,
        max: 8,
        step: 1,
        unit: '颗',
      },
      {
        key: 'randomPlanetCount.max',
        label: '随机行星数量 · 最多',
        kind: 'number',
        defaultValue: '2',
        min: 0,
        max: 8,
        step: 1,
        unit: '颗',
      },
      {
        key: 'dayTemperature.min',
        label: '昼温下限',
        kind: 'number',
        defaultValue: '-120',
        min: -200,
        max: 40,
        step: 1,
        unit: '°C',
      },
      {
        key: 'dayTemperature.max',
        label: '昼温上限',
        kind: 'number',
        defaultValue: '-60',
        min: -200,
        max: 40,
        step: 1,
        unit: '°C',
      },
      {
        key: 'nightTemperature.min',
        label: '夜温下限',
        kind: 'number',
        defaultValue: '-180',
        min: -220,
        max: 20,
        step: 1,
        unit: '°C',
      },
      {
        key: 'nightTemperature.max',
        label: '夜温上限',
        kind: 'number',
        defaultValue: '-100',
        min: -220,
        max: 20,
        step: 1,
        unit: '°C',
      },
      {
        key: 'mapSize.min',
        label: '地图边长 · 最少',
        kind: 'number',
        defaultValue: '120',
        min: 75,
        max: 250,
        step: 5,
      },
      {
        key: 'mapSize.max',
        label: '地图边长 · 最多',
        kind: 'number',
        defaultValue: '180',
        min: 75,
        max: 250,
        step: 5,
      },
      {
        key: 'tileFraction.min',
        label: '轨道落点比例下限',
        kind: 'number',
        defaultValue: '0.22',
        min: 0.05,
        max: 0.95,
        step: 0.01,
      },
      {
        key: 'tileFraction.max',
        label: '轨道落点比例上限',
        kind: 'number',
        defaultValue: '0.78',
        min: 0.05,
        max: 0.95,
        step: 0.01,
      },
      {
        key: 'numChunks.min',
        label: '岩核碎块 · 最少',
        kind: 'number',
        defaultValue: '2',
        min: 1,
        max: 8,
        step: 1,
      },
      {
        key: 'numChunks.max',
        label: '岩核碎块 · 最多',
        kind: 'number',
        defaultValue: '4',
        min: 1,
        max: 8,
        step: 1,
      },
      {
        key: 'iceRockReplaceChance.min',
        label: '覆冰（岩壁）概率下限',
        kind: 'number',
        defaultValue: '0.25',
        min: 0,
        max: 1,
        step: 0.01,
      },
      {
        key: 'iceRockReplaceChance.max',
        label: '覆冰（岩壁）概率上限',
        kind: 'number',
        defaultValue: '0.7',
        min: 0,
        max: 1,
        step: 0.01,
      },
      {
        key: 'iceTerrainCoverChance.min',
        label: '覆冰（地表）概率下限',
        kind: 'number',
        defaultValue: '0.15',
        min: 0,
        max: 1,
        step: 0.01,
      },
      {
        key: 'iceTerrainCoverChance.max',
        label: '覆冰（地表）概率上限',
        kind: 'number',
        defaultValue: '0.55',
        min: 0,
        max: 1,
        step: 0.01,
      },
    ],
  },
  {
    id: 'mesh',
    name: 'Show Mesh Energy Like Forming Caravan',
    author: 'Estrella6066',
    version: '1.0.0',
    description: '在装载运输舱、穿梭机和进入口袋地图时显示机械族电量。',
    settings: [],
    settingsNote: '没有 ModSettings：启用后即始终在装载界面显示机械族电量，无需额外配置。',
  },
]

export const MOD_BY_ID: Record<string, ModInfo> = Object.fromEntries(
  MODS.map((m) => [m.id, m]),
)

export function settingKey(modId: string, key: string): string {
  return `${modId}:${key}`
}

/** 所有设置项取各自默认值。 */
export function defaultSettings(mods: ModInfo[] = MODS): Record<string, string> {
  const out: Record<string, string> = {}
  for (const mod of mods) {
    for (const s of mod.settings) {
      out[settingKey(mod.id, s.key)] = s.defaultValue
    }
  }
  return out
}

export function cloneConfig(config: ConfigState): ConfigState {
  return {
    enabled: [...config.enabled],
    settings: { ...config.settings },
    ...(config.layout ? { layout: cloneLayout(config.layout) } : {}),
  }
}

/** 判断某个设置项是否偏离默认值（用于展示「已修改的设置」）。 */
export function isModifiedSetting(
  modId: string,
  key: string,
  value: string,
  mods: ModInfo[] = MODS,
): boolean {
  const mod = mods.find((m) => m.id === modId)
  const def = mod?.settings.find((s) => s.key === key)
  return !!def && def.defaultValue !== value
}

export const INITIAL_INSTALLS: Install[] = [
  {
    id: 'install-steam',
    platform: 'steam',
    path: 'D:\\SteamLibrary\\steamapps\\common\\RimWorld',
    version: '1.6.4633 rev1291',
  },
  {
    id: 'install-gog',
    platform: 'gog',
    path: 'D:\\GOG Games\\RimWorld',
    version: '1.6.4500 rev1288',
  },
]

const defaults = defaultSettings()

export const INITIAL_COMBOS: Combo[] = [
  {
    id: 'combo-daily',
    name: '玩家日常',
    note: '',
    updatedAt: '2026-12-14 21:10',
    config: {
      enabled: ['harmony', 'hugslib', 'tellme', 'betterloading'],
      settings: {
        ...defaults,
        [settingKey('betterloading', 'alwaysShowLoadingPanel')]: '关',
      },
    },
  },
  {
    id: 'combo-test-a',
    name: '测试-A',
    note: '',
    updatedAt: '2026-12-15 14:32',
    config: {
      enabled: ['harmony', 'hugslib', 'betterloading', 'pathfinding', 'tellme'],
      settings: {
        ...defaults,
        [settingKey('pathfinding', 'override.Muffalo')]: '两栖（amphibious）',
      },
    },
  },
  {
    id: 'combo-test-b',
    name: '测试-B',
    note: '',
    updatedAt: '2026-12-15 16:05',
    config: {
      enabled: ['harmony', 'hugslib', 'gravship', 'skipdoor', 'starsystem'],
      settings: {
        ...defaults,
        [settingKey('gravship', 'collapseDelayTicks')]: '240',
        [settingKey('skipdoor', 'muteSkipdoor')]: '开',
        [settingKey('skipdoor', 'disableTeleportSound')]: '开',
        [settingKey('skipdoor', 'disableDistortion')]: '开',
      },
    },
  },
]

export function initialConfigs(): Record<string, ConfigState> {
  const testA = INITIAL_COMBOS.find((c) => c.id === 'combo-test-a')!
  const daily = INITIAL_COMBOS.find((c) => c.id === 'combo-daily')!
  return {
    'install-steam': cloneConfig(testA.config),
    'install-gog': cloneConfig(daily.config),
  }
}

export function initialActiveCombos(): Record<string, string | null> {
  return {
    'install-steam': 'combo-test-a',
    'install-gog': 'combo-daily',
  }
}

/** 发布与上传页的模拟元数据：Package ID、依赖项与创意工坊 ID。 */
export const PUBLISH_META: Record<string, PublishMeta> = {
  harmony: { packageId: 'brrainz.harmony', dependencies: [], workshopId: '2009463077' },
  hugslib: { packageId: 'unlimitedhugs.hugslib', dependencies: [], workshopId: '818773962' },
  betterloading: {
    packageId: 'estrella6066.betterloading',
    dependencies: ['harmony', 'hugslib'],
    workshopId: '3247106281',
  },
  pathfinding: {
    packageId: 'estrella6066.pathfindingframework',
    dependencies: ['harmony'],
    workshopId: '3246981140',
  },
  tellme: {
    packageId: 'estrella6066.tellmeinrimworld',
    dependencies: [],
    workshopId: '3247200415',
  },
  gravship: {
    packageId: 'estrella6066.gravshipfleetpro',
    dependencies: ['harmony'],
    workshopId: '3247315520',
  },
  skipdoor: {
    packageId: 'estrella6066.skipdoorfreight',
    dependencies: ['harmony'],
    workshopId: '3247428813',
  },
  starsystem: {
    packageId: 'estrella6066.starsystemdemo',
    dependencies: ['harmony'],
  },
  mesh: {
    packageId: 'estrella6066.showmeshenergy',
    dependencies: ['harmony', 'betterloading'],
    workshopId: '3247549921',
  },
}

export function publishMetaFor(modId: string): PublishMeta {
  return (
    PUBLISH_META[modId] ?? {
      packageId: `estrella6066.${modId.replace(/[^a-z0-9]/gi, '').toLowerCase()}`,
      dependencies: [],
    }
  )
}

