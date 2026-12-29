// 模拟各种发送失败，检查什么时候压缩、什么时候不压。需要 ffmpeg，不连接 QQ。
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import { createRequire } from "node:module"
import os from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const SOURCE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "huitian-video-compress.js")
const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "video-compress-")))
process.on("exit", () => fs.rmSync(ROOT, { recursive: true, force: true }))
process.chdir(ROOT)

const MB30 = 30 * 1024 * 1024
const BIG = path.join(ROOT, "big.mp4"), SMALL = path.join(ROOT, "small.mp4")
execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=720x1280:r=30:d=9,noise=alls=40:allf=t", "-f", "lavfi", "-i", "sine=d=9",
  "-c:v", "libx264", "-preset", "ultrafast", "-b:v", "33M", "-minrate", "33M", "-maxrate", "33M", "-bufsize", "33M", "-shortest", BIG])
execFileSync("ffmpeg", ["-v", "error", "-y", "-t", "1", "-i", BIG, "-c:v", "libx264", "-b:v", "1M", SMALL])
assert.ok(fs.statSync(BIG).size > MB30)

// 假的官方机器人上传模块：和真的一样是 CommonJS，超过 30MiB 或文件类型就拒收
const UPLOADER = path.join(ROOT, "plugins/QQBot-Plugin/lib/modules/qq-official-bot/lib/message/chunked-upload.js")
fs.mkdirSync(path.dirname(UPLOADER), { recursive: true })
fs.writeFileSync(UPLOADER, `
const fs = require("node:fs")
exports.calls = []
exports.error = 'Request "x" failed with code(40093003): 群文件超过上限'
exports.ChunkedUploader = class { async upload(ep, file, type) {
  const size = fs.statSync(file).size
  exports.calls.push([type, size, file])
  if (type === 4 || size > ${MB30}) throw new Error(exports.error)
  return { file_info: "ok" }
} }`)
const sdk = createRequire(import.meta.url)(UPLOADER)

const logs = [], calls = []
globalThis.logger = { mark: m => logs.push(m), error: m => logs.push("ERR " + m) }
globalThis.plugin = class { constructor(o) { Object.assign(this, o) } }
globalThis.segment = { video: file => ({ type: "video", file }) }

let mode
const ERRORS = {
  big: { status: "failed", retcode: 100, wording: "video too large: 99 > 50" },
  rich: new Error("rich media transfer failed"),
  timeout: new Error("消息发送超时，too large"),
  mute: { retcode: 100, wording: "verify identify fail" },
}
const sizeOf = msg => Math.max(0, ...[msg].flat().map(s => {
  const f = s?.data?.file ?? s?.file
  if (Buffer.isBuffer(f)) return f.length
  return typeof f === "string" && !f.startsWith("http") ? fs.statSync(f.replace("file://", "")).size : 0
}))
const send = async msg => {
  calls.push(msg)
  if (mode === "always") throw ERRORS.big
  if (mode !== "ok" && sizeOf(msg) > MB30) throw ERRORS[mode]
  return { message_id: calls.length }
}
const makeBot = adapter => ({
  adapter,
  pickGroup: () => ({ sendMsg: async m => send(m), sendFile: async f => send({ type: "file", file: f }) }),
  pickFriend: () => ({ sendMsg: async m => send(m) }),
})
globalThis.Bot = { uin: ["qq", "official"], qq: makeBot("OneBotv11"), official: makeBot({ name: "QQBot" }) }
const officialPick = Bot.official.pickGroup

let n = 0
const load = async () => {
  const copy = path.join(ROOT, `plugin${++n}.mjs`)
  fs.copyFileSync(SOURCE, copy)
  const mod = await import(pathToFileURL(copy).href)
  assert.equal(Object.keys(mod).length, 1, "只能导出插件类")
  const p = new mod.videoCompress()
  await p.init()
  return p
}
let p = await load()

// 仿云崽 loader：引用时改原数组，异常放进返回值的 error
const makeEvent = id => {
  const group = Bot[id].pickGroup("g")
  return { bot: Bot[id], group, reply: async (msg, quote) => {
    if (quote) Array.isArray(msg) ? msg.unshift({ type: "reply" }) : msg = [{ type: "reply" }, msg]
    try { return await group.sendMsg(msg) } catch (err) { return { error: [err] } }
  } }
}
const reply = async (msg, quote) => { const e = makeEvent("qq"); assert.equal(await p.accept(e), undefined); return e.reply(msg, quote) }
const video = () => segment.video(BIG)
const compressed = () => logs.filter(l => l.includes("压缩后重发")).length
const isSmall = msg => sizeOf(msg) > 0 && sizeOf(msg) <= MB30

let failed = 0
const test = async (name, m, fn) => {
  calls.length = logs.length = sdk.calls.length = 0
  mode = m
  try { await fn(); console.log("PASS", name) } catch (e) { failed++; console.log("FAIL", name, e.message, logs) }
}

await test("发得出去的不压", "ok", async () => { await reply(video()); assert.equal(calls.length, 1); assert.equal(compressed(), 0) })
await test("太大：压缩后重发，只压一次", "big", async () => { const r = await reply(video()); assert.equal(calls.length, 2); assert.ok(isSmall(calls[1])); assert.ok(r.message_id); assert.equal(compressed(), 1) })
await test("竖屏比例不变", "big", async () => { await reply(video()); assert.equal(execFileSync("ffprobe", ["-v", "error", "-select_streams", "v", "-show_entries", "stream=width,height", "-of", "csv=p=0", calls[1].file]).toString().trim(), "720,1280") })
await test("文字和引用不丢、不重复", "rich", async () => { await reply(["hi", video()], true); assert.deepEqual(calls[1].map(s => s.type || s), ["reply", "hi", "video"]) })
await test("超时不重发", "timeout", async () => { const r = await reply(video()); assert.equal(calls.length, 1); assert.equal(r.error.length, 1) })
await test("禁言等失败不压", "mute", async () => { await reply(video()); assert.equal(calls.length, 1); assert.equal(compressed(), 0) })
await test("主动推送到群", "big", async () => { await Bot.qq.pickGroup("x").sendMsg([{ type: "video", data: { file: "file://" + BIG } }]); assert.equal(calls.length, 2); assert.ok(isSmall(calls[1])) })
await test("主动推送到私聊", "big", async () => { await Bot.qq.pickFriend("x").sendMsg(video()); assert.equal(calls.length, 2) })
await test("上传群文件失败改发视频", "big", async () => { await Bot.qq.pickGroup("x").sendFile(BIG); assert.equal(calls[1].type, "video"); assert.ok(isSmall(calls[1])) })
await test("Buffer 形式的视频", "big", async () => { await Bot.qq.pickGroup("x").sendMsg(segment.video(fs.readFileSync(BIG))); assert.equal(calls.length, 2) })
await test("压完还失败：抛原错误，不再重试", "always", async () => { await assert.rejects(Bot.qq.pickGroup("x").sendMsg(video()), e => e.retcode === 100); assert.equal(calls.length, 2) })
await test("文字、网址视频、小视频失败时不处理", "always", async () => {
  for (const m of ["hello", segment.video("http://a/b.mp4"), segment.video(SMALL)]) { calls.length = 0; await assert.rejects(Bot.qq.pickGroup("x").sendMsg(m)); assert.equal(calls.length, 1) }
})
await test("官方机器人不走这一层", "big", async () => { assert.equal(Bot.official.pickGroup, officialPick); const e = makeEvent("official"), r = e.reply; await p.accept(e); assert.equal(e.reply, r) })
await test("热重载后不会包两层", "big", async () => { p = await load(); await Bot.qq.pickGroup("x").sendMsg(video()); assert.equal(calls.length, 2); assert.equal(compressed(), 1) })
await test("后连上的账号会自动加上", "big", async () => { Bot.uin.push("kook"); Bot.kook = makeBot({ name: "KOOKBot" }); await p.accept(makeEvent("qq")); await Bot.kook.pickGroup("x").sendMsg(video()); assert.equal(calls.length, 2) })
await test("官方机器人：群文件已满时压缩重传", "ok", async () => { assert.equal((await new sdk.ChunkedUploader().upload("/v2/groups/x", BIG, 2)).file_info, "ok"); assert.equal(sdk.calls.length, 2); assert.ok(sdk.calls[1][1] <= MB30) })
await test("官方机器人：以文件发的视频改发视频", "ok", async () => { await new sdk.ChunkedUploader().upload("/v2/groups/x", BIG, 4); assert.deepEqual(sdk.calls.map(c => c[0]), [4, 2]) })
await test("官方机器人：当日额度用完不压", "ok", async () => { sdk.error = "failed with code(40093002): 当日累计上传超限"; await assert.rejects(new sdk.ChunkedUploader().upload("/v2/groups/x", BIG, 2)); assert.equal(sdk.calls.length, 1) })

console.log(failed ? `${failed} 项失败` : "全部通过")
process.exit(failed ? 1 : 0)
