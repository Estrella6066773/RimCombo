// 模拟数据：原型不读取真实环世界目录，也不连接 Steam/GOG/创意工坊/git。

import type {
  Combo,
  ConfigState,
  GitCommit,
  Install,
  ModInfo,
  ModVersionRecord,
  Platform,
  PublishMeta,
  VersionFile,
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
    note: '平时玩档用的轻量组合。',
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
    note: '测试寻路与加载界面改动。',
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
    note: '测试逆重舰队与折跃门改动。',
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

// ---- 开发者分组模拟数据：版本管理 / git 版本 / 发布与上传 ----
// 这些数据只用于演示交互与恢复流程，不读写真实文件、不调用真实 git，也不连接创意工坊。

function vf(path: string, size: string, hash: string): VersionFile {
  return { path, size, hash }
}

/** 本地模组的版本记录，按从新到旧排列；第一条为初始安装版本。 */
export const MOD_VERSION_HISTORY: Record<string, ModVersionRecord[]> = {
  betterloading: [
    {
      id: 'bl-1.0.0',
      version: '1.0.0',
      date: '2026-12-10',
      note: '当前安装版本：装载面板与穿梭机手动起飞。',
      files: [
        vf('About/About.xml', '1.2 KB', 'a1c9'),
        vf('Assemblies/BetterLoading.dll', '184 KB', '7f2e'),
        vf('Languages/ChineseSimplified/Keyed/BetterLoading.xml', '3.4 KB', 'c4d1'),
        vf('Source/BetterLoadingSettings.cs', '2.8 KB', '9b03'),
      ],
    },
    {
      id: 'bl-0.9.2',
      version: '0.9.2',
      date: '2026-11-28',
      note: '修复机械族人数设置未即时生效；补充中文说明。',
      files: [
        vf('About/About.xml', '1.2 KB', 'a1c9'),
        vf('Assemblies/BetterLoading.dll', '181 KB', '5d18'),
        vf('Languages/ChineseSimplified/Keyed/BetterLoading.xml', '3.4 KB', 'c4d1'),
        vf('Source/BetterLoadingSettings.cs', '2.8 KB', '9b03'),
      ],
    },
    {
      id: 'bl-0.9.0',
      version: '0.9.0',
      date: '2026-11-16',
      note: '加入载重与人数限制开关；本地化尚未补齐。',
      files: [
        vf('About/About.xml', '1.2 KB', 'a1c9'),
        vf('Assemblies/BetterLoading.dll', '181 KB', '5d18'),
        vf('Source/BetterLoadingSettings.cs', '2.8 KB', '9b03'),
      ],
    },
    {
      id: 'bl-0.8.0',
      version: '0.8.0',
      date: '2026-11-05',
      note: '首个可测试版本：只含载重限制与手动起飞。',
      files: [
        vf('About/About.xml', '1.1 KB', 'b7e4'),
        vf('Assemblies/BetterLoading.dll', '152 KB', '2a90'),
        vf('Source/BetterLoadingSettings.cs', '2.8 KB', '9b03'),
      ],
    },
  ],
  gravship: [
    {
      id: 'gf-2.2.11',
      version: '2.2.11',
      date: '2026-12-12',
      note: '当前安装版本：优化舰队起飞与地图保留逻辑。',
      files: [
        vf('About/About.xml', '1.3 KB', 'a91f'),
        vf('Assemblies/GravshipFleetPro.dll', '412 KB', 'c83b'),
        vf('Languages/ChineseSimplified/Keyed/GravshipFleetPro.xml', '5.1 KB', '7e21'),
        vf('Source/GravshipFleetProMod.cs', '9.4 KB', '1f76'),
      ],
    },
    {
      id: 'gf-2.2.9',
      version: '2.2.9',
      date: '2026-11-30',
      note: '修复坍塌延迟数值被重置为默认值的问题。',
      files: [
        vf('About/About.xml', '1.3 KB', 'a91f'),
        vf('Assemblies/GravshipFleetPro.dll', '401 KB', '6a0d'),
        vf('Languages/ChineseSimplified/Keyed/GravshipFleetPro.xml', '5.1 KB', '7e21'),
        vf('Source/GravshipFleetProMod.cs', '9.4 KB', '1f76'),
      ],
    },
    {
      id: 'gf-2.2.0',
      version: '2.2.0',
      date: '2026-11-08',
      note: '加入全组模式快切条；机械师设置项尚未拆分。',
      files: [
        vf('About/About.xml', '1.3 KB', 'a91f'),
        vf('Assemblies/GravshipFleetPro.dll', '388 KB', '4c92'),
        vf('Languages/ChineseSimplified/Keyed/GravshipFleetPro.xml', '5.1 KB', '7e21'),
        vf('Source/GravshipFleetProMod.cs', '8.9 KB', 'e0a3'),
      ],
    },
  ],
  skipdoor: [
    {
      id: 'sf-2.0.5',
      version: '2.0.5',
      date: '2026-12-08',
      note: '当前安装版本：补齐折跃门背景声音开关。',
      files: [
        vf('About/About.xml', '1.1 KB', 'd4b2'),
        vf('Assemblies/SkipdoorFreight.dll', '156 KB', '3e9a'),
        vf('Languages/ChineseSimplified/Keyed/SkipdoorFreight.xml', '2.7 KB', '88c1'),
        vf('Source/SkipdoorFreightSettings.cs', '4.2 KB', '6d45'),
      ],
    },
    {
      id: 'sf-2.0.3',
      version: '2.0.3',
      date: '2026-11-22',
      note: '修复传送音效开关在跨地图时失效。',
      files: [
        vf('About/About.xml', '1.1 KB', 'd4b2'),
        vf('Assemblies/SkipdoorFreight.dll', '152 KB', '2f71'),
        vf('Languages/ChineseSimplified/Keyed/SkipdoorFreight.xml', '2.7 KB', '88c1'),
        vf('Source/SkipdoorFreightSettings.cs', '4.2 KB', '6d45'),
      ],
    },
    {
      id: 'sf-2.0.0',
      version: '2.0.0',
      date: '2026-11-02',
      note: '加入折跃门货运与同地图自动寻路。',
      files: [
        vf('About/About.xml', '1.1 KB', 'd4b2'),
        vf('Assemblies/SkipdoorFreight.dll', '152 KB', '2f71'),
        vf('Languages/ChineseSimplified/Keyed/SkipdoorFreight.xml', '2.7 KB', '88c1'),
        vf('Source/SkipdoorFreightSettings.cs', '3.6 KB', '4a19'),
      ],
    },
  ],
}

/** 本地模组仓库的 git 提交记录，按从新到旧排列；第一条为初始 HEAD。 */
export const GIT_COMMITS: Record<string, GitCommit[]> = {
  betterloading: [
    {
      id: 'g-bl-4',
      hash: 'a3f91c2',
      subject: 'fix: 修复人数限制关闭后子项仍生效',
      author: 'Estrella6066',
      date: '2026-12-14 21:08',
    },
    {
      id: 'g-bl-3',
      hash: '7d2e4b0',
      subject: 'feat: 补全中文本地化与设置说明',
      author: 'Estrella6066',
      date: '2026-12-09 16:42',
    },
    {
      id: 'g-bl-2',
      hash: '5c1a8e9',
      subject: 'feat: 任务穿梭机改为手动起飞开关',
      author: 'Estrella6066',
      date: '2026-12-02 11:20',
    },
    {
      id: 'g-bl-1',
      hash: '2b8f6d3',
      subject: 'chore: 初始化 Better Loading 源码与 About',
      author: 'Estrella6066',
      date: '2026-11-18 09:15',
    },
  ],
  gravship: [
    {
      id: 'g-gf-3',
      hash: 'f82c1d4',
      subject: 'feat: 起飞后延迟坍塌改为可配置',
      author: 'Estrella6066',
      date: '2026-12-12 18:35',
    },
    {
      id: 'g-gf-2',
      hash: 'b61e9a7',
      subject: 'fix: 地图保留设置在全组模式切换后丢失',
      author: 'Estrella6066',
      date: '2026-12-04 13:10',
    },
    {
      id: 'g-gf-1',
      hash: '39d4c22',
      subject: 'chore: 初始化 Gravship Fleet Pro 源码',
      author: 'Estrella6066',
      date: '2026-11-10 10:02',
    },
  ],
  skipdoor: [
    {
      id: 'g-sf-3',
      hash: '6c7a2f9',
      subject: 'feat: 增加禁用折跃门背景声音开关',
      author: 'Estrella6066',
      date: '2026-12-08 15:26',
    },
    {
      id: 'g-sf-2',
      hash: 'e4b0d18',
      subject: 'fix: 传送音效设置未写入配置',
      author: 'Estrella6066',
      date: '2026-11-22 20:14',
    },
    {
      id: 'g-sf-1',
      hash: '1a9f5c3',
      subject: 'chore: 初始化 Skipdoor Freight 源码',
      author: 'Estrella6066',
      date: '2026-11-02 09:40',
    },
  ],
  tellme: [
    {
      id: 'g-tm-3',
      hash: 'c20d8b5',
      subject: 'feat: 支持把任务进度写入存档信件栏',
      author: 'Estrella6066',
      date: '2026-12-11 11:03',
    },
    {
      id: 'g-tm-2',
      hash: '9e71f4a',
      subject: 'fix: 选择题来信在切图后丢失',
      author: 'Estrella6066',
      date: '2026-11-29 17:48',
    },
    {
      id: 'g-tm-1',
      hash: '4a6c3d0',
      subject: 'chore: 初始化 TellMeInRimWorld 源码',
      author: 'Estrella6066',
      date: '2026-11-07 14:22',
    },
  ],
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

export function initialVersionIds(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(MOD_VERSION_HISTORY).map(([modId, records]) => [modId, records[0].id]),
  )
}

export function initialGitHeads(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(GIT_COMMITS).map(([modId, commits]) => [modId, commits[0].id]),
  )
}
