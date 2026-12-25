// RimCombo 程序专属数据目录：放在程序所在文件夹下的 RimCombo/，方便整份拷走。
//
// 维护说明 · 联动
//   comboStore、programSettings 都通过本模块取路径并读写 JSON。
//   开发服务与预览服务的本机接口读写这里的文件。
//   网页版程序根目录取 tools/ 的上一级，也就是当前这份 RimCombo 程序所在目录。
//   单文件 exe 的程序根目录取 exe 所在文件夹，组合与设置写在旁边的 RimCombo/。
//
// 维护说明 · 易错
//   不要把用户数据写到系统 AppData。游戏自己的 ModsConfig.xml 仍留在 RimWorld 配置目录。
//   写入先落临时文件再替换，避免写到一半留下坏文件。
//   RimCombo/ 是运行时数据，不进版本库。

import fs from 'node:fs'
import path from 'node:path'
import { isSea } from 'node:sea'
import { fileURLToPath } from 'node:url'

const TOOLS_DIR = path.dirname(fileURLToPath(import.meta.url))

/** 返回当前 RimCombo 程序所在目录。 */
export function programRoot() {
  // 单文件 exe 的脚本跑在虚拟文件系统里，用户数据必须写到 exe 旁边，不能写进可执行文件内部。
  if (isSea()) return path.dirname(process.execPath)
  return path.resolve(TOOLS_DIR, '..')
}

/** 返回程序专属数据目录，对应 PCL 的程序目录下 PCL 文件夹。 */
export function programDataDir() {
  return path.join(programRoot(), 'RimCombo')
}

/** 返回程序专属数据目录中的某个文件路径。 */
export function programDataFile(fileName) {
  return path.join(programDataDir(), fileName)
}

/** 确保程序专属数据目录存在。 */
export function ensureProgramDataDir() {
  fs.mkdirSync(programDataDir(), { recursive: true })
}

/** 读取 JSON 文件；文件不存在时返回 null。 */
export function readJsonFile(filePath) {
  if (!fs.existsSync(filePath)) return null
  return JSON.parse(fs.readFileSync(filePath, 'utf8'))
}

/** 把对象写成 JSON 文件。 */
export function writeJsonFile(filePath, value) {
  ensureProgramDataDir()
  const tempPath = `${filePath}.${process.pid}.tmp`
  fs.writeFileSync(tempPath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
  fs.renameSync(tempPath, filePath)
}
