// 用假的森空岛接口检查攻略、公告图和推送。需要 ffmpeg，不联网，不连接 QQ。
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { after, beforeEach, test } from "node:test"
import { fileURLToPath, pathToFileURL } from "node:url"

const SOURCE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "huitian-endfield.js")
const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "endfield-")))
after(() => fs.rmSync(ROOT, { recursive: true, force: true }))
process.chdir(ROOT)

const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text) }
write("package.json", JSON.stringify({ name: "trss-yunzai", version: "9.9.9", type: "module" }))
write("lib/common/common.js", "export default { makeForwardMsg: (e, nodes, title) => ({ type: 'node', nodes, title }) }")
write("lib/puppeteer/puppeteer.js", "export default { screenshot: async (name, data) => { globalThis.shots.push(data); return { type: 'image', file: Buffer.from('page') } } }")
write("plugins/example/huitian-endfield.js", fs.readFileSync(SOURCE, "utf8"))
const png = size => execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", `color=red:s=${size}`, "-frames:v", "1", "-f", "image2pipe", "-c:v", "png", "-"])
const PNG = png("2400x3000"), WIDE = png("3000x1500")
const widthOf = file => execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=width", "-of", "csv=p=0", file]).toString().trim()

/* 假接口：签名不对就和真的一样拒绝 */
const TOKEN = "test-token", IMG = "https://img.test/"
const text = (id, t) => [id, { id, kind: "text", text: { inlineElements: [{ kind: "text", text: { text: t } }] } }]
const image = (id, width = 1000) => [id, { id, kind: "image", image: { url: `${IMG}${id}.png`, width: String(width) } }]
const doc = (...blocks) => ({ blockIds: blocks.map(b => b[0]), blockMap: Object.fromEntries(blocks) })
const table = { t1: { id: "t1", kind: "table", table: { rowIds: ["r"], columnIds: ["c"], cellMap: { r_c: { childIds: ["cell"] } } } } }
const guideDoc = {
  documentMap: {
    d1: doc(text("a", "短"), image("g1"), image("icon", 80)),
    d2: { blockIds: ["b", "t1", "g2"], blockMap: { ...Object.fromEntries([text("b", "这是一段足够长的攻略正文"), text("cell", "表格里的字"), image("g2")]), ...table } },
    d3: doc(...[3, 4, 5, 6, 7, 8].map(i => image(`g${i}`))),
  },
  widgetCommonMap: { w: { tabList: [["1", "甲"], ["2", "乙"], ["3", "丙"]].map(([tabId, title]) => ({ tabId, title })), tabDataMap: { 1: { content: "d1" }, 2: { content: "d2" }, 3: { content: "d3" } } } },
}
let anns, failImage, requests, posts, names
const makeAnn = (id, extra = {}) => ({ id: String(id), title: `公告${id}`, publishedAtTs: 1700000000 + id, textSlice: [], imageListSlice: [], videoListSlice: [], format: "", ...extra })
const api = {
  "/web/v1/wiki/item/catalog": q => q.get("typeMainId") === "1" ? names && { catalog: [{ typeSub: [{ name: "干员", items: names.map(name => ({ name })) }, { name: "武器", items: [{ name: "长刀" }] }] }] } : ({ catalog: [{ typeSub: [
    { name: "基建攻略", items: [{ itemId: "9", name: "蓝图集" }] },
    { name: "干员攻略", items: [{ itemId: "1", name: "【玩家攻略】佩丽卡" }] },
  ] }] }),
  "/web/v1/wiki/item/info": () => ({ item: { document: guideDoc } }),
  "/web/v1/home/index": q => {
    if (Number(q.get("pageSize")) > 10 || !q.get("sortType")) return null
    return { list: anns.slice(0, 10).map(item => ({ item })) }
  },
  "/web/v1/user/items": q => {
    if (!posts || q.get("userId") !== "1538998963366" || Number(q.get("pageSize")) > 10) return null
    const page = Number(atob(q.get("pageToken") || "") || 0)
    return { list: (posts[page] || []).map(item => ({ item, user: { nickname: "猫冬MT" } })), hasMore: page + 1 < posts.length, pageToken: btoa(String(page + 1)) }
  },
  "/web/v1/item": q => ({ item: anns.find(a => a.id === q.get("id")) }),
}
globalThis.fetch = async (url, { headers = {} } = {}) => {
  requests.push(url)
  const json = body => ({ ok: true, status: 200, json: async () => body })
  if (url.startsWith(IMG)) {
    if (failImage) return { ok: false, status: 404 }
    return { ok: true, status: 200, arrayBuffer: async () => (url.includes("wide") ? WIDE : PNG) }
  }
  const u = new URL(url), timestamp = String(Math.floor(Date.now() / 1000))
  if (u.pathname === "/web/v1/auth/refresh") return json({ code: 0, timestamp, data: { token: TOKEN } })
  const head = JSON.stringify({ platform: "3", timestamp: headers.timestamp, dId: "", vName: "1.0.0" })
  const hmac = crypto.createHmac("sha256", TOKEN).update(u.pathname + u.search.slice(1) + headers.timestamp + head).digest("hex")
  if (headers.sign !== crypto.createHash("md5").update(hmac).digest("hex")) return json({ code: 10000, message: "请求异常" })
  const data = api[u.pathname](u.searchParams)
  return json(data ? { code: 0, data } : { code: 10001, message: "参数错误" })
}

/* 假云崽 */
globalThis.shots = []
globalThis.logger = { mark() {}, warn() {}, error() {} }
globalThis.segment = { image: file => ({ type: "image", file }) }
globalThis.plugin = class { constructor(o) { Object.assign(this, o) } reply(m) { return this.e.reply(m) } }
const store = new Map(), sets = new Map()
globalThis.redis = {
  get: async k => store.get(k) ?? null, set: async (k, v) => void store.set(k, v),
  sMembers: async k => [...sets.get(k) || []],
  sAdd: async (k, v) => void sets.set(k, (sets.get(k) || new Set()).add(v)), sRem: async (k, v) => void sets.get(k)?.delete(v),
}
const load = async file => (await import(pathToFileURL(path.resolve(file)))).HuitianEndfield
const HuitianEndfield = await load("plugins/example/huitian-endfield.js")
const run = async (msg, extra = {}, Tool = HuitianEndfield) => {
  const out = [], p = new Tool(), rule = p.rule.find(r => r.reg.test(msg))
  if (!rule) return null
  p.e = { msg, self_id: 1, user_id: 2, reply: async m => void out.push(m), ...extra }
  assert.equal(await p[rule.fnc](), true)
  return out
}
const flat = m => [m].flat(9).flatMap(x => (x?.type === "node" ? flat(x.nodes) : [x]))
const images = out => flat(out).filter(x => x?.type === "image")
const words = out => flat(out).filter(x => typeof x === "string").join("\n")
const official = { bot: { adapter: { name: "QQBot" } } }

const post = (title, ids, extra = {}) => ({ gameId: 3, title, imageListSlice: ids.map(id => ({ url: `${IMG}${id}.png`, width: 2560 })), ...extra })

beforeEach(() => {
  anns = [3, 2, 1].map(i => makeAnn(i)); failImage = false; posts = []; names = ["佩丽卡", "新干员", "横图", "管理员 (男)", "管理员 (女)"]; requests = []; shots.length = 0; store.clear(); sets.clear()
  Object.assign(globalThis[Symbol.for("huitian-endfield")], { ann: new Map(), failed: new Map(), writers: new Map(), names: null })
})

test("攻略列表：干员攻略排最前，去掉【玩家攻略】", async () => {
  const s = words(await run("#终末地攻略"))
  assert.ok(s.indexOf("干员攻略") < s.indexOf("基建攻略"))
  assert.ok(s.includes("佩丽卡") && !s.includes("玩家攻略"))
})
test("全部作者合并转发，小图标不发，表格文字保留", async () => {
  const out = await run("#终末地佩丽卡攻略"), node = out.at(-1)
  assert.equal(node.type, "node")
  assert.equal(images(node).length, 8)
  assert.ok(words(node).includes("表格里的字") && !words(node).includes("短"))
})
test("竖图压到 1600 宽，横图压到 2560 宽，第二次用缓存", async () => {
  posts = [[post("【明日方舟·终末地】横图·攻略", ["wide1"])]]
  const file = path.join(ROOT, "x.jpg")
  for (const [msg, width] of [["#终末地佩丽卡攻略1", "1600"], ["#终末地横图攻略", "2560"]]) {
    await run(msg)
    requests = []
    fs.writeFileSync(file, images(await run(msg))[0].file)
    assert.equal(widthOf(file), width)
    assert.ok(!requests.some(u => u.startsWith(IMG)))
  }
})
test("加数字只发一位作者，超出时说明有几份", async () => {
  assert.ok(words(await run("#zmd佩丽卡攻略3")).includes("作者：丙"))
  assert.ok(words(await run("#终末地佩丽卡攻略9")).includes("只有 3 份"))
})
test("官方机器人一次只发一位作者，最多 4 张图", async () => {
  assert.equal(images(await run("#终末地佩丽卡攻略", official)).length, 1)
  assert.equal(images(await run("#终末地佩丽卡攻略3", official)).length, 4)
})
test("分类名列出目录，找不到时提示", async () => {
  assert.ok(words(await run("#终末地基建攻略")).includes("蓝图集"))
  assert.ok(words(await run("#终末地没有这个攻略")).includes("没有找到"))
})
test("另外加的作者排在 Wiki 后面，翻页也能找到，同一干员的几篇合在一起", async () => {
  posts = [
    [post("【明日方舟·终末地】佩丽卡α·武器/装备·配装配队攻略一图流", ["p1"]), post("佩丽卡卡池歪了", ["no1"])],
    [post("【终末地】佩丽卡→庄方宜队配装调整", ["no2"]), post("【明日方舟】佩丽卡·攻略", ["no3"]), post("【明日方舟·终末地】佩丽卡·角色攻略：一图流】", ["p2"])],
  ]
  const node = (await run("#终末地佩丽卡攻略")).at(-1)
  assert.ok(words(node).includes("4. 猫冬MT"))
  assert.equal(images(node).length, 10)
  const used = requests.filter(u => u.startsWith(IMG)).map(u => u.slice(IMG.length))
  assert.ok(used.includes("p1.png") && used.includes("p2.png") && !used.some(u => u.startsWith("no")))
  assert.ok(words(await run("#终末地佩丽卡攻略4")).includes("作者：猫冬MT"))
  assert.ok(words(await run("#终末地佩丽卡攻略1")).includes("作者：甲"))
})
test("Wiki 还没收录的新干员，作者发了就能查", async () => {
  posts = [[post("【明日方舟·终末地】新干员·角色攻略：配装配队攻略一图流】", ["n1"])]]
  assert.ok(words(await run("#终末地攻略")).includes("新干员、佩丽卡"))
  const out = await run("#终末地新干员攻略")
  assert.ok(words(out).includes("新干员攻略 1/1　作者：猫冬MT"))
  assert.equal(images(out).length, 1)
})
test("作者的帖子按官方干员名归类，活动名不算；干员目录取不到时用攻略目录", async () => {
  const guide = (name, id) => post(`【明日方舟·终末地】${name}·攻略`, [id])
  posts = [[guide("管理员β", "m1"), guide("管理员", "m2"), guide("某活动", "m3"), guide("佩丽卡", "m4")]]
  assert.ok(words(await run("#终末地攻略")).includes("管理员、佩丽卡"))
  assert.equal(images(await run("#终末地管理员攻略")).length, 2)
  assert.ok(words(await run("#终末地某活动攻略")).includes("没有找到"))
  names = null; globalThis[Symbol.for("huitian-endfield")].names = null
  assert.ok(words(await run("#终末地佩丽卡攻略4")).includes("猫冬MT"))
})
test("作者的帖子取不到时，Wiki 的攻略照常发", async () => {
  posts = null
  const node = (await run("#终末地佩丽卡攻略")).at(-1)
  assert.equal(images(node).length, 8)
  assert.ok(!words(node).includes("猫冬MT"))
})
test("不带 # 的聊天和上传攻略不响应", async () => {
  for (const msg of ["终末地佩丽卡攻略", "#佩丽卡攻略", "#终末地上传攻略", "#终末地公告栏"]) assert.equal(await run(msg), null, msg)
})
test("公告列表图带署名，标题转义", async () => {
  anns[0].title = "<b>标题</b>"
  assert.equal(images(await run("#终末地公告")).length, 1)
  assert.ok(shots[0].by.includes("TRSS-Yunzai 9.9.9 & huitian-endfield.js"))
  assert.ok(!shots[0].body.includes("<b>标题"))
})
test("公告正文按官方排版，加粗、链接、转义都对", async () => {
  anns[0] = makeAnn(3, {
    textSlice: [{ id: "2", c: "第二段<script>" }, { id: "1", c: "第一段" }, { id: "3", c: "网址" }], imageListSlice: [{ id: "p", url: `${IMG}p.png` }],
    format: JSON.stringify({ data: [
      { type: "paragraph", contents: [{ type: "text", contentId: "1", bold: true }] }, { type: "image", imageId: "p" },
      { type: "paragraph", contents: [{ type: "text", contentId: "2" }, { type: "link", contentId: "3" }] }] }),
  })
  const out = await run("#终末地公告最新"), { body } = shots[0]
  const at = ["<b>第一段</b>", "data:image/jpeg", "第二段&#60;script&#62;", 'class="link">网址'].map(s => body.indexOf(s))
  assert.ok(at.every((v, i) => v > (at[i - 1] ?? -1)), at.join())
  assert.ok(words(out).includes("article?id=3"))
})
test("视频公告只放一次封面", async () => {
  anns[0] = makeAnn(3, { imageListSlice: [{ id: "c", url: `${IMG}c.png` }], videoListSlice: [{ id: "v", cover: { url: `${IMG}v.png` } }], textSlice: [{ id: "1", c: "字" }], format: JSON.stringify({ data: [{ type: "paragraph", contents: [{ type: "text", contentId: "1" }] }] }) })
  assert.ok(words(await run("#终末地公告1")).includes("看视频"))
  assert.equal(shots[0].body.split("<img").length - 1, 1)
})
test("图片取不到也能出公告；官方机器人不带网址", async () => {
  anns[0] = makeAnn(3, { imageListSlice: [{ id: "z", url: `${IMG}missing.png` }] })
  failImage = true
  const out = await run("#终末地公告 3", official)
  assert.equal(images(out).length, 1); assert.equal(words(out), "")
})
test("公告编号不存在时提示", async () => {
  assert.ok(words(await run("#终末地公告99999")).includes("获取失败"))
  assert.ok(words(await run("#终末地公告8")).includes("只有最近 3 条"))
})

// 假的 sharp 装在单独的目录里，免得影响其他用例
for (const broken of [false, true]) test(broken ? "sharp 出错时改用 ffmpeg" : "有 sharp 就用 sharp", async () => {
  const dir = path.join(ROOT, `sharp-${broken}`), cacheDir = path.join(ROOT, "temp/huitian-endfield")
  write(`${dir}/node_modules/sharp/package.json`, JSON.stringify({ name: "sharp", type: "module", exports: "./index.js" }))
  write(`${dir}/node_modules/sharp/index.js`, `export default () => { const o = { metadata: async () => ({ width: 1, height: 2 }), toBuffer: async () => { globalThis.sharpUsed++; if (${broken}) throw new Error("坏了"); return Buffer.from("by-sharp") } }; for (const k of ["resize", "flatten", "jpeg"]) o[k] = () => o; return o }`)
  for (const f of ["lib/common/common.js", "lib/puppeteer/puppeteer.js", "plugins/example/huitian-endfield.js"]) write(`${dir}/${f}`, fs.readFileSync(f, "utf8"))
  write(`${dir}/package.json`, '{"type":"module"}')
  fs.rmSync(cacheDir, { recursive: true, force: true }); globalThis.sharpUsed = 0
  const [first] = images(await run("#终末地佩丽卡攻略1", {}, await load(`${dir}/plugins/example/huitian-endfield.js`)))
  fs.rmSync(cacheDir, { recursive: true, force: true })
  assert.equal(sharpUsed, 1)
  if (broken) assert.equal(first.file.readUInt16BE(0), 0xffd8)
  else assert.equal(first.file.toString(), "by-sharp")
})

/* 推送 */
const GROUP = "10001", SEEN = `Yz:EndUID:Ann:SeenIds:${GROUP}`
const setup = (mode = {}) => {
  const sent = []
  globalThis.Bot = {
    gl: new Map([[10001, { group_id: 10001, bot_id: "b" }]]), b: { adapter: { name: mode.official ? "QQBot" : "OneBotv11" } },
    pickGroup: () => ({ sendMsg: async m => { if (mode.fail === "throw") throw new Error("x"); if (mode.fail === "return") return { error: [new Error("y")] }; sent.push(m); return { message_id: 1 } } }),
  }
  return sent
}
const push = () => new HuitianEndfield().task.fnc()
const seen = () => JSON.parse(store.get(SEEN) || "[]")

test("订阅后第一次不补发，之后只推新的，不重复", async () => {
  const sent = setup()
  await run("#终末地订阅公告", { isGroup: true, group_id: 10001, isMaster: true })
  await push(); assert.equal(sent.length, 0)
  anns.unshift(makeAnn(4)); await push(); await push()
  assert.equal(sent.length, 1); assert.ok(words(sent).includes("id=4"))
  await run("#终末地取消订阅公告", { isGroup: true, group_id: 10001, isMaster: true })
  anns.unshift(makeAnn(5)); await push(); assert.equal(sent.length, 1)
})
for (const [who, extra, ok] of [
  ["主人", { isMaster: true, sender: { role: "member" } }, true],
  ["群主", { sender: { role: "owner" } }, true],
  ["管理员", { sender: { role: "admin" } }, true],
  ["只有成员资料的管理员", { sender: {}, member: { is_admin: true } }, true],
  ["普通群员", { sender: { role: "member" }, member: {} }, false],
  ["刚被撤掉管理的人（资料还是旧的）", { sender: { role: "member" }, member: { is_admin: true } }, false],
  ["查不到身份的人", {}, false],
]) test(`公告订阅权限：${who}${ok ? "可以" : "不可以"}改`, async () => {
  const KEY = "Yz:EndUID:Ann:SubGroups", e = { isGroup: true, group_id: 10001, ...extra }
  const has = async () => (await redis.sMembers(KEY)).includes(GROUP)
  for (const prefix of ["#", "/", ""]) {
    await redis.sRem(KEY, GROUP)
    await run(`${prefix}终末地订阅公告`, e); assert.equal(await has(), ok)
    await redis.sAdd(KEY, GROUP)
    await run(`${prefix}zmd取消订阅公告`, e); assert.equal(await has(), !ok)
  }
})
test("一次超过 3 条时，多出来的只列标题", async () => {
  const sent = setup(); await redis.sAdd("Yz:EndUID:Ann:SubGroups", GROUP); store.set(SEEN, '["0"]')
  anns = [5, 4, 3, 2, 1].map(i => makeAnn(i)); await push()
  assert.equal(images(sent).length, 3); assert.ok(sent.at(-1).includes("还有 2 条"))
})
for (const fail of ["throw", "return"]) test(`发送失败会重试，连续 3 次后跳过（${fail}）`, async () => {
  const mode = { fail }; setup(mode); await redis.sAdd("Yz:EndUID:Ann:SubGroups", GROUP); store.set(SEEN, '["2","1"]')
  await push(); await push(); assert.ok(!seen().includes("3"))
  await push(); assert.ok(seen().includes("3"))
})
test("机器人没上线时不算失败，等下次再推", async () => {
  setup(); Bot.gl.clear(); await redis.sAdd("Yz:EndUID:Ann:SubGroups", GROUP); store.set(SEEN, '["2","1"]')
  for (let i = 0; i < 4; i++) await push()
  assert.ok(!seen().includes("3"))
})
test("官方机器人的群推送不带网址", async () => {
  const sent = setup({ official: true }); await redis.sAdd("Yz:EndUID:Ann:SubGroups", GROUP); store.set(SEEN, '["2","1"]')
  await push(); assert.equal(images(sent).length, 1); assert.equal(words(sent), "")
})
