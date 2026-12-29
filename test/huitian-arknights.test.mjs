// 用假的森空岛接口检查方舟攻略。需要 ffmpeg，不联网，不连接 QQ。
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { after, beforeEach, test } from "node:test"
import { fileURLToPath, pathToFileURL } from "node:url"

const SOURCE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "huitian-arknights.js")
const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "arknights-")))
after(() => fs.rmSync(ROOT, { recursive: true, force: true }))
process.chdir(ROOT)

const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text) }
write("package.json", '{"type":"module"}')
write("lib/common/common.js", "export default { makeForwardMsg: (e, nodes, title) => ({ type: 'node', nodes, title }) }")
write("plugins/arknights-plugin/utils/common.js", "export const get_name_from_nickname = n => ({ 小狐狸: '铃兰', 洁哥: '安洁莉娜' })[n] || n")
write("plugins/example/huitian-arknights.js", fs.readFileSync(SOURCE, "utf8"))
const PNG = execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=red:s=2400x3000", "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "-"])

/* 假接口：签名不对、一页超过 10 条都和真的一样拒绝 */
const TOKEN = "test-token", IMG = "https://img.test/"
const [A, B, C, BACKUP] = ["9148403282026", "1262580452907", "4936475131455", "4084979912122"]
const NAMES = { [A]: "在修铁钳号", [B]: "年宝龙泡泡", [C]: "十三天天", [BACKUP]: "克林霉喵" }
let posts, requests, broken, book, clock = 1700000000
const post = (title, images, extra = {}) => ({ id: `${++clock}`, gameId: 1, title, publishedAtTs: clock, imageListSlice: images.map(i => ({ url: `${IMG}${i}.png` })), ...extra })
globalThis.fetch = async (url, { headers = {} } = {}) => {
  requests.push(url)
  const json = body => ({ ok: true, status: 200, json: async () => body })
  if (url.startsWith(IMG)) return { ok: true, status: 200, arrayBuffer: async () => PNG }
  const u = new URL(url), timestamp = String(Math.floor(Date.now() / 1000)), q = u.searchParams
  if (u.pathname === "/h5/v1/game/arknights/char-book/list") return json(book ? { code: 0, data: { characters: book.map(name => ({ name })) } } : { code: 1, message: "维护中" })
  if (u.pathname === "/web/v1/auth/refresh") return json({ code: 0, timestamp, data: { token: TOKEN } })
  const head = JSON.stringify({ platform: "3", timestamp: headers.timestamp, dId: "", vName: "1.0.0" })
  const hmac = crypto.createHmac("sha256", TOKEN).update(u.pathname + u.search.slice(1) + headers.timestamp + head).digest("hex")
  if (headers.sign !== crypto.createHash("md5").update(hmac).digest("hex")) return json({ code: 10000, message: "请求异常" })
  if (u.pathname !== "/web/v1/user/items" || Number(q.get("pageSize")) > 10 || broken.has(q.get("userId"))) return json({ code: 10001, message: "参数错误" })
  const all = posts[q.get("userId")] || [], start = Number(atob(q.get("pageToken") || "") || 0), end = start + 10
  return json({ code: 0, data: { list: all.slice(start, end).map(item => ({ item, user: { nickname: NAMES[q.get("userId")] } })), hasMore: end < all.length, pageToken: btoa(String(end)) } })
}

/* 假云崽 */
globalThis.logger = { mark() {}, warn() {}, error() {} }
globalThis.segment = { image: file => ({ type: "image", file }) }
globalThis.plugin = class { constructor(o) { Object.assign(this, o) } reply(m) { return this.e.reply(m) } }
const { HuitianArknights } = await import(pathToFileURL(path.resolve("plugins/example/huitian-arknights.js")))
const run = async (msg, extra = {}) => {
  const out = [], p = new HuitianArknights(), rule = p.rule.find(r => r.reg.test(msg))
  if (!rule) return null
  p.e = { msg, self_id: 1, user_id: 2, reply: async m => void out.push(m), ...extra }
  assert.equal(await p[rule.fnc](), true)
  return out
}
const flat = m => [m].flat(9).flatMap(x => (x?.type === "node" ? flat(x.nodes) : [x]))
const images = out => flat(out).filter(x => x?.type === "image")
const words = out => flat(out).filter(x => typeof x === "string").join("\n")
const pictures = () => requests.filter(u => u.startsWith(IMG)).map(u => u.slice(IMG.length, -4))
const pages = () => requests.filter(u => u.includes("/user/items")).length
const state = globalThis[Symbol.for("huitian-arknights")]

beforeEach(() => {
  requests = []; broken = new Set()
  book = ["莫菲丝", "涤火杰西卡", "玛恩纳", "推进之王", "铃兰", "安洁莉娜", "予愿安洁莉娜", "银灰", "凛御银灰", "黑", "逻各斯", "圣约送葬人", "塞雷娅", "卡涅利安", "维娜·维多利亚", "Mon3tr", "砾"]
  Object.assign(state, { index: null, checkedAt: 0, building: null })
  for (const dir of ["data", "temp"]) fs.rmSync(dir, { recursive: true, force: true })
  posts = {
    [A]: [
      post("「莫菲丝」培养专精推荐一图流", ["a1", "a2"]),
      post("「莫菲丝」天赋技能一图流前瞻解析", ["old"]),
      post("标准寻访轮换推荐「涤火杰西卡」「玛恩纳」", ["cover", "jessica", "mlynar"]),
      post("「星星不愿入睡」新增模组测评&养成攻略", ["event"]),
      post("「莫菲丝」培养专精推荐一图流", ["endfield"], { gameId: 3 }),
    ],
    [B]: [
      post("「莫菲丝」培养专精推荐一图流", ["b1"]),
      post("「莫菲丝」搭子+玩法推荐", ["b2"]),
      post("中坚寻访干员培养推荐(推王、铃兰)", ["b3", "b4"]),
      post("「重启锚点」玩法汇总解析", ["b5"]),
    ],
    [C]: [post("「予愿安洁莉娜」 干员养成一图流攻略", ["c1"]), post("「安洁莉娜」 干员养成一图流攻略", ["c2"])],
    [BACKUP]: [post("可汗一图流——莫菲丝", ["k1"]), post("可汗一图流之——凛御银灰", ["k2"])],
  }
})

test("列表：活动名、终末地的帖子不算，新的在前", async () => {
  const s = words(await run("#方舟攻略"))
  for (const name of ["莫菲丝", "玛恩纳", "推进之王", "铃兰", "凛御银灰"]) assert.ok(s.includes(name), name)
  for (const name of ["星星不愿入睡", "重启锚点", "推王"]) assert.ok(!s.includes(name), name)
  assert.ok(s.indexOf("凛御银灰") < s.indexOf("玛恩纳"))
})
test("全部作者合并转发：带署名、日期、原帖，同一作者取主攻略加玩法，不用后备作者", async () => {
  const node = (await run("#方舟莫菲丝攻略")).at(-1)
  assert.equal(node.type, "node")
  assert.deepEqual(pictures().sort(), ["a1", "a2", "b1", "b2"])
  const s = words(node)
  assert.ok(s.includes("1. 在修铁钳号\n2. 年宝龙泡泡") && !s.includes("克林霉喵"))
  assert.match(s, /原帖：https:\/\/www\.skland\.com\/article\?id=\d+/)
  assert.match(s, /（2023\/11\/\d+）/)
})
test("加数字只看一位作者，超出时说明有几份", async () => {
  const out = await run("#明日方舟莫菲丝攻略2")
  assert.ok(words(out).includes("莫菲丝攻略 2/2　作者：年宝龙泡泡"))
  assert.equal(images(out).length, 2)
  assert.ok(words(await run("#方舟莫菲丝攻略9")).includes("只有 2 份"))
})
test("一篇写两个干员：去掉封面，要找的放前面，并说明还写了谁", async () => {
  const out = await run("#方舟玛恩纳攻略")
  assert.deepEqual(pictures().sort(), ["jessica", "mlynar"])
  assert.ok(words(out).includes("这篇还写了涤火杰西卡"))
  requests = []
  fs.rmSync("temp", { recursive: true, force: true })
  await run("#方舟玛恩纳攻略")
  assert.equal(pictures()[0], "mlynar")
})
test("前面几位没做的干员才用后备作者", async () => {
  assert.ok(words(await run("#方舟凛御银灰攻略")).includes("作者：克林霉喵"))
})
test("认得别名；重名时让写全名，全名优先", async () => {
  assert.ok(words(await run("#方舟小狐狸攻略")).includes("铃兰攻略"))
  assert.ok(words(await run("#方舟推王攻略")).includes("推进之王攻略"))
  assert.ok(words(await run("#方舟安洁攻略")).includes("请写全名"))
  assert.ok(words(await run("#方舟安洁莉娜攻略")).startsWith("正在取安洁莉娜"))
  assert.ok(words(await run("#方舟凛御攻略")).includes("凛御银灰攻略"))
  assert.ok(words(await run("#方舟不存在攻略")).includes("没有找到"))
  assert.ok(words(await run("#方舟砾攻略")).includes("「砾」还没有作者做攻略"))
})
test("标题里的简称、错字都对到官方名字，不用手写名单", async () => {
  const pool = (a, b) => post(`标准寻访干员培养推荐(${a}、${b})`, ["x", "y"])
  posts = { [A]: [pool("逻各斯进店", "圣葬"), pool("赛雷娅", "卡列涅安"), pool("维娜维多利亚", "M3"), pool("洁哥", "认不出的"), post("「黑流树海」养成攻略", ["z"])] }
  const s = words(await run("#方舟攻略"))
  assert.equal(s.match(/共 (\d+) 个/)[1], "7")
  for (const name of ["逻各斯", "圣约送葬人", "塞雷娅", "卡涅利安", "维娜·维多利亚", "Mon3tr", "安洁莉娜"]) assert.ok(s.includes(name), name)
  assert.ok(words(await run("#方舟安洁莉娜攻略")).includes("还写了认不出的"))
})
test("图鉴取不到时用上次的名单", async () => {
  await run("#方舟攻略")
  book = null; state.checkedAt = 0
  assert.ok(words(await run("#方舟莫菲丝攻略")).includes("在修铁钳号"))
})
test("卫戍攻略、别的游戏和不带 # 的聊天不响应", async () => {
  for (const msg of ["#方舟卫戍攻略", "#方舟卫戍协议攻略", "#终末地佩丽卡攻略", "方舟莫菲丝攻略", "#莫菲丝攻略"]) assert.equal(await run(msg), null, msg)
})
test("图片压到 1600 宽，第二次用缓存", async () => {
  await run("#方舟凛御银灰攻略")
  requests = []
  fs.writeFileSync("x.jpg", images(await run("#方舟凛御银灰攻略"))[0].file)
  assert.equal(execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=width", "-of", "csv=p=0", "x.jpg"]).toString().trim(), "1600")
  assert.equal(requests.length, 0)
})
test("官方机器人一次只发一位作者，不带网址，最多 4 张图", async () => {
  posts[A][0].imageListSlice = [1, 2, 3, 4, 5, 6].map(i => ({ url: `${IMG}m${i}.png` }))
  const out = await run("#方舟莫菲丝攻略", { bot: { adapter: { name: "QQBot" } } })
  assert.equal(images(out).length, 4)
  assert.ok(!words(out).includes("http") && out.every(m => m?.type !== "node"))
})
test("目录存盘，过期后只翻新帖，新干员马上能查", async () => {
  posts[A].push(...Array.from({ length: 40 }, (_, i) => post(`日常${i}`, ["x"], { publishedAtTs: 1600000000 - i })))
  await run("#方舟攻略")
  assert.equal(pages(), 8) // 5 + 1 + 1 + 1
  requests = []; state.index = null; state.checkedAt = Date.now()
  await run("#方舟攻略")
  assert.equal(pages(), 0)
  posts[A].unshift(post("「某新人」培养专精推荐一图流", ["n1"])); book.push("某新人")
  state.checkedAt = 0
  assert.ok(words(await run("#方舟某新人攻略")).includes("某新人攻略 1/1"))
  assert.equal(pages(), 4)
})
test("一位作者取不到不影响别人，下次补上；全取不到才报错", async () => {
  broken = new Set([A])
  assert.ok(words(await run("#方舟莫菲丝攻略")).includes("年宝龙泡泡"))
  broken = new Set()
  assert.ok(words(await run("#方舟莫菲丝攻略")).includes("在修铁钳号"))
  Object.assign(state, { index: null, checkedAt: 0 }); fs.rmSync("data", { recursive: true, force: true })
  broken = new Set([A, B, C, BACKUP])
  assert.ok(words(await run("#方舟莫菲丝攻略")).includes("稍后再试"))
})
