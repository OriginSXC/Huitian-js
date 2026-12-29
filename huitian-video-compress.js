// 大视频自动压缩 v1.0.0
// https://github.com/OriginSXC/Huitian-video-compress
//
// 视频因为“太大 / 群文件满了”发不出去时，自动压到 30MB 以内再发一次。先照常发原视频，发得出去的一律不压。
//
// 覆盖范围：
//   1. 官方机器人（QQBot-Plugin）：包住它的上传步骤 ChunkedUploader.upload。QQ 把群里超过 30MiB 的视频算作群文件，
//      群文件不能再传的群会在这一步报 40093003「群文件超过上限」。
//   2. 其他账号（QQ 号 / NapCat、OneBot、KOOK 等）：包住 e.reply 和 群/好友对象的 sendMsg、sendFile，
//      所以指令回复和主动推送都管。发送失败、且错误看起来是大小或空间问题才压缩。
//
// 不会处理：
//   - 超时（可能其实已经发出去了，重发会变成两条）、被禁言、掉线等和大小无关的失败
//   - 网址形式的视频、合并转发里的视频
//   - 约 20 分钟以上的视频（压进 30MB 会糊得没法看），按原来的失败处理
//
// 没有指令，放进 plugins/example 就生效，保存后自动重载；停用：删掉本文件并重启云崽。需要 TRSS-Yunzai，系统装有 ffmpeg。
// 注意：只导出插件类，别导出普通函数（加载器会把它们当插件 new 一遍）。

import { AsyncLocalStorage } from "node:async_hooks"
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { createRequire } from "node:module"
import fs from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"

// ffmpeg / ffprobe 不在 PATH 里时，改成完整路径
const FFMPEG = "ffmpeg"
const FFPROBE = "ffprobe"

const UPLOADER = path.resolve("plugins/QQBot-Plugin/lib/modules/qq-official-bot/lib/message/chunked-upload.js")
const TMP = path.resolve("temp/video-compress")
const TYPE_VIDEO = 2
const TYPE_FILE = 4
const VIDEO_EXT = /\.(mp4|mov|mkv|flv|webm|m4v)$/i
// 官方机器人“群文件超过上限”；其余是各协议端“文件太大 / 空间不足 / 富媒体上传失败”的说法
const TOO_BIG = /40093003|超过上限|超[过出].{0,8}(大小|限制)|(文件|视频).{0,6}[过太]大|(群文件|空间).{0,6}(已?满|不足)|too (large|big)|exceeds? .{0,20}(size|limit)|rich media transfer failed/i
const MAYBE_SENT = /超时|time(d )?-?out|ETIMEDOUT/i
const MiB = 1024 * 1024
const LIMIT = 30 * MiB
const TARGET = 28 * MiB
const AUDIO_KBPS = 64
const MIN_VIDEO_KBPS = 120
const FFMPEG_TIMEOUT = 8 * 60 * 1000
const KEEP_RESULT = 3 * 60 * 1000 // 被动回复到期后适配器会再发一次，留着结果给它复用

const log = (level, msg) => {
  try { globalThis.logger?.[level]?.(`[大视频压缩] ${msg}`) } catch {}
}
const mb = n => (n / MiB).toFixed(1) + "MB"

function run(cmd, args, timeout) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] })
    let out = "", err = ""
    const timer = setTimeout(() => child.kill("SIGKILL"), timeout)
    child.stdout.on("data", d => { out += d })
    child.stderr.on("data", d => { err = (err + d).slice(-500) })
    child.on("error", e => { clearTimeout(timer); reject(e) })
    child.on("close", (code, sig) => {
      clearTimeout(timer)
      code === 0 ? resolve(out) : reject(new Error(`${cmd} ${sig || code}: ${err.trim()}`))
    })
  })
}

// 降低优先级，压缩时不抢云崽的 CPU；Windows 没有 nice
const runLow = (cmd, args, timeout) => process.platform === "win32"
  ? run(cmd, args, timeout)
  : run("nice", ["-n", "10", cmd, ...args], timeout)

function plan(seconds, target = TARGET) {
  const video = Math.floor(target * 8 / 1000 / seconds) - AUDIO_KBPS
  if (!(seconds > 0) || video < MIN_VIDEO_KBPS) return null
  const kbps = Math.min(video, 3000)
  return { kbps, side: kbps >= 1000 ? 1280 : kbps >= 400 ? 854 : 640 }
}

async function compress(file) {
  const seconds = Number(await run(FFPROBE, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], 20000))
  await fs.mkdir(TMP, { recursive: true })
  for (const name of await fs.readdir(TMP)) { // 清掉重启时没来得及删的旧文件
    const old = path.join(TMP, name)
    const st = await fs.stat(old).catch(() => null)
    if (st && Date.now() - st.mtimeMs > 30 * 60 * 1000) await fs.rm(old, { force: true }).catch(() => {})
  }
  const out = path.join(TMP, `${process.pid}-${Date.now()}.mp4`)
  let target = TARGET
  try {
    for (let i = 0; i < 2; i++) {
      const p = plan(seconds, target)
      if (!p) throw new Error(`视频太长（${Math.round(seconds / 60)} 分钟），压不进 30MB`)
      // 长边缩到 side，横竖屏都适用；不放大
      const scale = `scale='if(gte(iw,ih),min(${p.side},iw),-2)':'if(gte(iw,ih),-2,min(${p.side},ih))'`
      await runLow(FFMPEG, ["-v", "error", "-nostdin", "-y", "-i", file,
        "-map", "0:v:0", "-map", "0:a:0?", "-vf", scale, "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p",
        "-b:v", `${p.kbps}k`, "-maxrate", `${Math.round(p.kbps * 1.5)}k`, "-bufsize", `${p.kbps * 3}k`, "-threads", "3",
        "-c:a", "aac", "-b:a", `${AUDIO_KBPS}k`, "-ac", "2", "-movflags", "+faststart", out], FFMPEG_TIMEOUT)
      const { size } = await fs.stat(out)
      if (size <= LIMIT) return { file: out, size }
      target = Math.floor(target * LIMIT / size * 0.93)
    }
    throw new Error("压了两次仍超过 30MB")
  } catch (e) {
    await fs.rm(out, { force: true })
    throw e
  }
}

const jobs = new Map()
let queue = Promise.resolve()

function getCompressed(file, stat) {
  const key = `${file}|${stat.size}|${stat.mtimeMs}`
  let job = jobs.get(key)
  if (!job) {
    job = queue.then(() => compress(file)) // 一次只压一个
    queue = job.catch(() => {})
    jobs.set(key, job)
    job.then(r => r.file, () => null).then(out => {
      setTimeout(() => {
        jobs.delete(key)
        if (out) fs.rm(out, { force: true }).catch(() => {})
      }, KEEP_RESULT).unref()
    })
  }
  return job
}

const abortable = (promise, signal) => {
  if (!signal) return promise
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason)
    signal.addEventListener("abort", stop, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop))
  })
}

// 只取错误里的说明文字和错误码，不碰可能带着整条消息内容的字段
function errorText(e, depth = 0) {
  if (e == null || depth > 3) return ""
  if (typeof e !== "object") return String(e).slice(0, 500)
  if (Array.isArray(e)) return e.slice(0, 5).map(i => errorText(i, depth + 1)).join(" ")
  return ["name", "message", "wording", "msg", "code", "retcode", "err_code", "error", "data", "response", "cause"]
    .map(k => { try { return errorText(e[k], depth + 1) } catch { return "" } }).join(" ")
}

const isTooBig = e => {
  const text = errorText(e)
  return TOO_BIG.test(text) && !MAYBE_SENT.test(text)
}

/** 压缩并打日志；压不了返回 null */
async function tryCompress(file, stat, signal) {
  log("mark", `${mb(stat.size)} 的视频因大小或群文件已满发送失败，压缩后重发`)
  const started = Date.now()
  try {
    const result = await abortable(getCompressed(file, stat), signal)
    log("mark", `压缩完成 ${mb(stat.size)} → ${mb(result.size)}，用时 ${Math.round((Date.now() - started) / 1000)} 秒`)
    return result
  } catch (e) {
    if (signal?.aborted) throw e
    log("error", `压缩失败：${e.message}`)
    return null
  }
}

const ORIGINAL = Symbol.for("video-compress.original") // 热重载时从原函数重新包，不会包两层
const wrapped = (original, fn) => Object.assign(fn, { [ORIGINAL]: original })
const unwrap = fn => fn?.[ORIGINAL] || fn

// ---------- 1. 官方机器人 ----------

function installUploader(ChunkedUploader) {
  const proto = ChunkedUploader.prototype
  const upload = unwrap(proto.upload)
  proto.upload = wrapped(upload, async function (endpointPath, filePath, fileType, options = {}) {
    try {
      return await upload.call(this, endpointPath, filePath, fileType, options)
    } catch (error) {
      const isVideo = fileType === TYPE_VIDEO || (fileType === TYPE_FILE && VIDEO_EXT.test(options.fileName || filePath))
      if (!isVideo || options.signal?.aborted || !isTooBig(error)) throw error
      const stat = await fs.stat(filePath).catch(() => null)
      if (!stat || stat.size <= LIMIT) throw error
      const result = await tryCompress(filePath, stat, options.signal)
      if (!result) throw error
      return upload.call(this, endpointPath, result.file, TYPE_VIDEO, { ...options, fileName: "video.mp4" })
    }
  })
}

// ---------- 2. 其他账号 ----------

const inside = new AsyncLocalStorage() // e.reply 里面又会调 group.sendMsg，只让最外层处理
const isOfficial = bot => bot?.adapter?.name === "QQBot" || bot?.adapter?.id === "QQBot"

/** 把视频来源变成本地文件；网址等返回 null。temp 表示是这里写出来的临时文件 */
async function toLocal(file) {
  if (file instanceof Uint8Array || (typeof file === "string" && file.startsWith("base64://"))) {
    const buffer = typeof file === "string" ? Buffer.from(file.slice(9), "base64") : Buffer.from(file)
    if (buffer.length <= LIMIT) return null
    await fs.mkdir(TMP, { recursive: true })
    const name = path.join(TMP, `src-${createHash("md5").update(buffer).digest("hex")}`)
    await fs.writeFile(name, buffer)
    return { file: name, temp: true }
  }
  if (typeof file !== "string" || /^(https?|data):/i.test(file)) return null
  return { file: file.startsWith("file://") ? fileURLToPath(file) : path.resolve(file) }
}

async function shrink(source) {
  const local = await toLocal(source).catch(() => null)
  if (!local) return null
  try {
    const stat = await fs.stat(local.file).catch(() => null)
    if (!stat?.isFile() || stat.size <= LIMIT) return null
    return (await tryCompress(local.file, stat))?.file ?? null
  } finally {
    if (local.temp) await fs.rm(local.file, { force: true }).catch(() => {})
  }
}

const videoSource = seg => {
  if (!seg || typeof seg !== "object") return null
  const data = seg.data && typeof seg.data === "object" ? seg.data : seg
  if (seg.type === "video") return data.file
  if (seg.type === "file" && VIDEO_EXT.test(data.name || (typeof data.file === "string" ? data.file : ""))) return data.file
  return null
}

/** 返回换成压缩版的消息；没有能压的视频时返回 null */
async function shrinkMessage(msg) {
  let changed = false
  const list = []
  for (const seg of Array.isArray(msg) ? msg : [msg]) {
    const source = videoSource(seg)
    const file = source && await shrink(source)
    if (file) changed = true
    list.push(file ? segment.video(file) : seg)
  }
  return changed ? (Array.isArray(msg) ? list : list[0]) : null
}

/** 发送失败的错误；发成功返回 undefined。有的适配器抛异常，有的放在返回值的 error 里 */
const failureOf = res => {
  if (!res || typeof res !== "object") return
  if (Array.isArray(res.error) ? res.error.length : res.error) return res.error
  if (res.status === "failed") return res
}

function wrapSend(send, retry) {
  return wrapped(send, async function (...args) {
    if (inside.getStore()) return send.apply(this, args)
    return inside.run(true, async () => {
      // 云崽会往原数组里插引用/艾特，先留一份原样的，重发时才不会插两遍
      const [msg, ...rest] = args
      const copy = Array.isArray(msg) ? [...msg] : msg
      let res, thrown
      try { res = await send.call(this, msg, ...rest) } catch (e) { thrown = e }
      const error = thrown ?? failureOf(res)
      if (error && isTooBig(error)) {
        const again = await retry(copy).catch(e => log("error", `处理失败：${e.message}`))
        if (again) return again.call(this, send, rest)
      }
      if (thrown !== undefined) throw thrown
      return res
    })
  })
}

const retryMessage = async msg => {
  const small = await shrinkMessage(await msg)
  return small && function (send, rest) { return send.call(this, small, ...rest) }
}

function wrapTarget(target) {
  if (!target || typeof target !== "object") return target
  const sendMsg = unwrap(target.sendMsg), sendFile = unwrap(target.sendFile)
  try {
    if (typeof sendMsg === "function") {
      target.sendMsg = wrapSend(sendMsg, retryMessage)
      // 大视频常被插件改成“上传群文件”，失败时压缩后当视频发
      if (typeof sendFile === "function")
        target.sendFile = wrapSend(sendFile, async source => {
          if (typeof source === "string" && !source.startsWith("base64://") && !VIDEO_EXT.test(source)) return null
          const small = await shrink(source)
          return small && function () { return sendMsg.call(this, segment.video(small)) }
        })
    }
  } catch {} // 只读对象就算了
  return target
}

const MINE = Symbol("video-compress.this-load")
function wrapBots() {
  let ids = []
  try { ids = [...Bot.uin] } catch {}
  for (const id of ids) {
    const bot = Bot[id]
    if (!bot || isOfficial(bot)) continue
    for (const key of ["pickGroup", "pickFriend"]) {
      const pick = bot[key]
      if (typeof pick !== "function" || pick[MINE]) continue
      const original = unwrap(pick)
      try { bot[key] = Object.assign(wrapped(original, function (...args) { return wrapTarget(original.apply(this, args)) }), { [MINE]: true }) } catch {}
    }
  }
}

// ---------- 启动 ----------

try {
  // 与适配器共用同一个 CJS 模块实例，改原型即生效
  installUploader(createRequire(import.meta.url)(UPLOADER).ChunkedUploader)
} catch (e) {
  if (e.code !== "MODULE_NOT_FOUND") log("error", `官方机器人部分没有生效：${e.message}`)
}

export class videoCompress extends plugin {
  constructor() {
    super({
      name: "大视频自动压缩",
      dsc: "视频因太大或群文件已满发不出去时，压到 30MB 内重发",
      event: "message",
      priority: -1000000,
      rule: [],
    })
  }

  init() {
    wrapBots()
  }

  // 每条消息处理前：补上新连上的账号，并包住这条消息的回复。不返回值，不影响其他插件
  async accept(e) {
    wrapBots()
    if (isOfficial(e.bot) || typeof e.reply !== "function" || e.reply[ORIGINAL]) return
    e.reply = wrapSend(e.reply, retryMessage)
    wrapTarget(e.group)
    wrapTarget(e.friend)
  }
}
