/**
 * 明日方舟干员攻略图  v1.0.0
 *
 * 图来自森空岛几位作者的帖子，保留署名和原帖链接，不用登录，也不用申请密钥。
 *
 *   #方舟攻略 / #方舟攻略列表    看有哪些干员
 *   #方舟莫菲丝攻略             发这个干员的全部攻略（官方机器人只发第 1 位作者的）
 *   #方舟莫菲丝攻略2            只看第 2 位作者的
 * 「方舟」也可以写成「明日方舟」。压缩图片优先用 sharp，没有就用 ffmpeg。
 * 装了 arknights-plugin 的话，可以用它的干员别名。
 */
import fs from "node:fs"
import path from "node:path"
import crypto from "node:crypto"
import { spawn } from "node:child_process"
import common from "../../lib/common/common.js"

const CONFIG = {
  priority: 10,          // 要排在其他「XX攻略」插件前面
  // 森空岛作者，填个人主页网址里的数字，按这个顺序发。名字和帖子会自动拉取
  authors: ["9148403282026", "1262580452907", "4936475131455"],
  backups: ["4084979912122"], // 上面几位都没做的干员才用
  indexMinutes: 60,      // 多久查一次新帖和新干员
  imageDays: 14,         // 压缩后的图片保留多久
  maxWidth: 1600,        // 竖图最宽多少像素
  wideWidth: 2560,       // 横图最宽多少像素，横图字小，压太窄看不清
  maxHeight: 14000,
  quality: 82,           // 图片清晰度 1～100，越大越清晰
  ffmpeg: "ffmpeg",      // 没有 sharp 时用它压缩，两个都没有就直接发原图
}

const HOST = "https://zonai.skland.com"
const WEB = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Referer: "https://www.skland.com/",
  Origin: "https://www.skland.com",
}
const CACHE_DIR = path.join(process.cwd(), "temp/huitian-arknights")
const INDEX_FILE = path.join(process.cwd(), "data/huitian-arknights/posts.json")
const RULE = 2           // 认标题的规则改了就加 1，会重新整理一遍目录
const TAG = "[方舟攻略]"
const AUTHORS = [...CONFIG.authors, ...CONFIG.backups]
const cache = (globalThis[Symbol.for("huitian-arknights")] ||= { token: null, index: null, building: null, checkedAt: 0, busy: new Set() })

// QQ 官方机器人：不让发网址，每条消息能回的次数也有限
const isOfficial = e => e.bot?.adapter?.name === "QQBot" || e.adapter_name === "QQBot"

/* ---------- 森空岛接口 ---------- */

async function getJson(url, headers) {
  const res = await fetch(url, { headers: { ...WEB, ...headers }, signal: AbortSignal.timeout(20000) })
  const json = await res.json().catch(() => null)
  if (!json) throw new Error(`HTTP ${res.status}`)
  return json
}

// 网页端没登录时也会领一个临时 token，用来给请求签名
async function getToken(force) {
  if (!force && cache.token && Date.now() - cache.token.at < 30 * 60000) return cache.token
  const json = await getJson(`${HOST}/web/v1/auth/refresh`, { platform: "3", vName: "1.0.0" })
  if (json.code !== 0 || !json.data?.token) throw new Error(`领取 token 失败：${json.message || json.code}`)
  cache.token = { value: json.data.token, skew: Number(json.timestamp) - Math.floor(Date.now() / 1000), at: Date.now() }
  return cache.token
}

async function skland(api, query) {
  for (let i = 0; ; i++) {
    const token = await getToken(i > 0)
    const timestamp = String(Math.floor(Date.now() / 1000) + token.skew)
    const head = { platform: "3", timestamp, dId: "", vName: "1.0.0" } // 键的顺序参与签名，别动
    const hmac = crypto.createHmac("sha256", token.value).update(api + query + timestamp + JSON.stringify(head)).digest("hex")
    const sign = crypto.createHash("md5").update(hmac).digest("hex")
    const json = await getJson(`${HOST}${api}?${query}`, { ...head, sign })
    if (json.code === 0) return json.data
    if (i) throw new Error(`${json.message || "接口异常"}（${json.code}）`)
  }
}

/* ---------- 认标题 ---------- */

// 不是干员攻略的帖子
const NOT_GUIDE = /新增|策略玩法|卫戍|关卡|商店|材料|小游戏|抽取建议|实用干员|局外|★/

// 返回 { names, kind }：guide 单个干员的攻略，play 玩法搭配，preview 技能前瞻，pool 卡池轮换（一篇写两个干员）
function parseTitle(title) {
  const text = String(title || "").trim()
  if (NOT_GUIDE.test(text)) return null
  const quoted = [...text.matchAll(/「([^」]+)」/g)].map(m => m[1])
  let names, kind
  if (/^(?:标准|中坚)寻访/.test(text)) {
    kind = "pool"
    names = quoted.length ? quoted : (text.match(/[(（]([^)）]+)[)）]/)?.[1] || "").split(/[、,，]/)
  } else if (/^可汗一图流/.test(text)) {
    kind = "guide"
    names = [text.replace(/^可汗一图流(?:之)?[\s—-]*/, "")]
  } else {
    const [, name, rest] = text.match(/^(?:新干员)?「([^」]+)」(.*)$/) || text.match(/^([^「」【】(（|｜\s]{1,12}?)的?((?:干员养成|养成|培养专精|正确玩法).*)$/) || []
    if (!name) return null
    names = [name]
    kind = /玩法|搭子|搭配/.test(rest) ? "play" : /培养|养成|专精|测评/.test(rest) ? "guide" : /天赋/.test(rest) ? "preview" : ""
  }
  names = names.map(n => n.trim()).filter(Boolean)
  return kind && names.length ? { names, kind } : null
}

/* ---------- 攻略目录 ---------- */

// 翻作者的帖子。since 之后没有新帖就停，置顶帖不影响判断
async function crawl(id, since) {
  const posts = []
  let name = ""
  let token = ""
  for (let page = 0; page < 150; page++) {
    const data = await skland("/web/v1/user/items", `userId=${id}&pageSize=10&sortType=2${token && `&pageToken=${encodeURIComponent(token)}`}`)
    const items = (data?.list || []).map(i => i.item).filter(Boolean)
    name ||= data?.list?.[0]?.user?.nickname || ""
    for (const item of items) {
      const images = (item.imageListSlice || []).map(i => i.url).filter(url => /^https:\/\//.test(url || ""))
      if (Number(item.gameId) !== 1 || !images.length || !parseTitle(item.title)) continue
      posts.push({ id: String(item.id), time: Number(item.publishedAtTs || item.timestamp || 0), title: item.title.trim(), images })
    }
    const last = Number(items.at(-1)?.publishedAtTs || items.at(-1)?.timestamp || 0)
    if (!data?.hasMore || !data.pageToken || data.pageToken === token || last <= since) break
    token = data.pageToken
  }
  return { name, posts }
}

// 官方干员图鉴，新干员上线就有
async function getNames() {
  const json = await getJson(`${HOST}/h5/v1/game/arknights/char-book/list`)
  const names = (json.data?.characters || []).map(c => c.name).filter(Boolean)
  if (json.code !== 0 || !names.length) throw new Error(json.message || "干员图鉴是空的")
  return names
}

function readIndex() {
  if (cache.index?.rule !== RULE) {
    cache.index = null
    try {
      const saved = JSON.parse(fs.readFileSync(INDEX_FILE, "utf8"))
      if (saved.rule === RULE) cache.index = saved
    } catch { /* 还没整理过 */ }
  }
  return cache.index
}

// 某位作者取不到时保留他上次的；一位都没取到才算失败
async function update(full) {
  const old = readIndex()?.authors || {}
  let failed = 0
  const [names, ...entries] = await Promise.all([
    getNames().catch(error => {
      logger.warn(`${TAG} 干员图鉴获取失败：${error.message}`)
      return readIndex()?.names
    }),
    ...AUTHORS.map(async id => {
      const before = old[id]
      try {
        const whole = full || !before
        const fresh = await crawl(id, whole ? 0 : before.newest)
        const posts = [...new Map([...(whole ? [] : before.posts), ...fresh.posts].map(p => [p.id, p])).values()].sort((a, b) => b.time - a.time)
        return [id, { name: fresh.name || before?.name || id, posts, newest: posts[0]?.time || 0 }]
      } catch (error) {
        failed++
        logger.warn(`${TAG} 作者 ${before?.name || id} 的帖子获取失败：${error.message}`)
        return [id, before]
      }
    }),
  ])
  if (failed === AUTHORS.length) throw new Error("所有作者的帖子都没取到")
  if (!names) throw new Error("干员图鉴没取到")
  const authors = Object.fromEntries(entries.filter(([, author]) => author))
  cache.index = { rule: RULE, fullAt: full && !failed ? Date.now() : cache.index?.fullAt || 0, names, authors }
  cache.checkedAt = Date.now()
  fs.mkdirSync(path.dirname(INDEX_FILE), { recursive: true })
  fs.writeFileSync(`${INDEX_FILE}.tmp`, JSON.stringify(cache.index))
  fs.renameSync(`${INDEX_FILE}.tmp`, INDEX_FILE)
  return cache.index
}

const build = full => (cache.building ||= update(full).finally(() => { cache.building = null }))
const missing = index => !index || AUTHORS.some(id => !index.authors[id])

async function getIndex() {
  const index = readIndex()
  if (missing(index)) return build(!index)
  if (Date.now() - cache.checkedAt > CONFIG.indexMinutes * 60000) {
    // 每周在后台从头整理一遍，跟上作者改过或删掉的旧帖
    if (Date.now() - index.fullAt > 7 * 86400000) {
      cache.checkedAt = Date.now()
      build(true).catch(error => logger.warn(`${TAG} 重新整理目录失败：${error.message}`))
    } else await build(false).catch(error => logger.warn(`${TAG} 检查新帖失败，先用上次的目录：${error.message}`))
  }
  return cache.index
}

/* ---------- 找干员 ---------- */

const clean = name => String(name).replace(/[\s·•・]/g, "").toLowerCase()
// a 里的字按顺序都在 b 里，最多允许 miss 个不在
const within = (a, b, miss = 0) => {
  let at = 0
  for (const char of a) {
    const found = b.indexOf(char, at)
    if (found < 0) { if (--miss < 0) return false } else at = found + 1
  }
  return true
}

// 装了 arknights-plugin 的话，借它的别名表认外号
async function loadAlias() {
  try {
    return (await import("../arknights-plugin/utils/common.js")).get_name_from_nickname
  } catch { return name => name }
}

// 把标题里的写法对到官方名字；对不上的是活动名之类，不要。
// fuzzy：卡池帖的标题里一定是干员，所以简称（圣葬）和错字（赛雷娅）也认
function toOfficial(raw, names, alias, fuzzy) {
  const key = clean(raw), all = names.map(name => [name, clean(name)])
  const exact = value => all.find(([, k]) => k === clean(value))?.[0]
  const only = list => (list.length === 1 ? list[0][0] : undefined)
  return exact(raw) || exact(alias(raw) || "")
    || all.filter(([, k]) => k.length > 1 && key.startsWith(k)).sort((a, b) => b[1].length - a[1].length)[0]?.[0]
    || (fuzzy && key.length > 1 && (only(all.filter(([, k]) => within(key, k)))
      || (key.length > 2 && only(all.filter(([, k]) => k.length === key.length && within(key, k, 1))))))
    || ""
}

// 官方干员名 → 每位作者的攻略。新的排在前面
async function getOperators() {
  const index = await getIndex(), alias = await loadAlias(), operators = new Map()
  // 查别名每次都要读文件，标题里的名字查过就记住；图鉴有变化时重来
  const version = index.names.join()
  if (cache.known?.version !== version) cache.known = { version, names: new Map() }
  const official = (raw, fuzzy) => {
    const known = cache.known.names, key = `${fuzzy}${raw}`
    if (!known.has(key)) known.set(key, toOfficial(raw, index.names, alias, fuzzy))
    return known.get(key)
  }
  for (const id of AUTHORS) {
    const author = index.authors[id]
    for (const post of author?.posts || []) {
      const parsed = parseTitle(post.title)
      if (!parsed) continue
      const names = parsed.names.map(raw => official(raw, parsed.kind === "pool"))
      names.forEach((name, i) => {
        if (!name) return
        if (!operators.has(name)) operators.set(name, { name, newest: 0, found: [] })
        const operator = operators.get(name)
        operator.newest = Math.max(operator.newest, post.time)
        operator.found.push({ id, post, kind: parsed.kind, images: pickImages(post.images, names, i), others: names.map((n, k) => n || parsed.names[k]).filter((_, k) => k !== i) })
      })
    }
  }
  // 要找的干员：全名、别名，或者只写了一部分但只有一个对得上
  const find = raw => {
    const name = toOfficial(raw, index.names, alias, false)
    if (name) return { name, operator: operators.get(name), similar: [] }
    const all = [...operators.keys()], part = all.filter(n => clean(n).includes(clean(raw)))
    const similar = part.length || clean(raw).length < 2 ? part : all.filter(n => within(clean(raw), clean(n)))
    return similar.length === 1 ? { name: similar[0], operator: operators.get(similar[0]), similar } : { similar }
  }
  return { find, list: [...operators.values()].sort((a, b) => b.newest - a.newest), authors: index.authors }
}

// 卡池轮换一篇写两个干员，一般按标题顺序一人一张，前面可能多一张封面。
// 偶尔有顺序写反的，所以两张都发，只把要找的那张放前面
function pickImages(images, names, i) {
  if (names.length < 2) return images
  const pages = images.length === names.length + 1 ? images.slice(1) : images
  return pages.length === names.length ? [pages[i], ...pages.filter((_, k) => k !== i)] : images
}

// 每位作者取一篇主攻略，有玩法搭配的再加一篇
function getGuides(operator, authors) {
  const guides = []
  for (const id of AUTHORS) {
    if (CONFIG.backups.includes(id) && guides.length) continue
    const mine = operator.found.filter(f => f.id === id)
    const main = ["guide", "pool", "preview"].map(kind => mine.find(f => f.kind === kind)).find(Boolean)
    const posts = [main, mine.find(f => f.kind === "play")].filter(Boolean)
    if (posts.length) guides.push({ author: authors[id].name, posts })
  }
  return guides
}

/* ---------- 图片 ---------- */

// sharp 不一定装在云崽根目录，找不到就用 ffmpeg；只找一次
let sharpModule
const loadSharp = () => (sharpModule ||= import("sharp").then(m => m.default, () => null))

async function compress(input) {
  const sharp = await loadSharp()
  if (sharp) {
    try {
      const { width, height } = await sharp(input, { limitInputPixels: 2e8 }).metadata()
      return await sharp(input, { limitInputPixels: 2e8 })
        .resize({ width: width > height ? CONFIG.wideWidth : CONFIG.maxWidth, height: CONFIG.maxHeight, fit: "inside", withoutEnlargement: true })
        .flatten({ background: "#ffffff" })
        .jpeg({ quality: CONFIG.quality })
        .toBuffer()
    } catch (error) {
      logger.warn(`${TAG} sharp 压缩失败，改用 ffmpeg：${error.message}`)
    }
  }
  return compressByFfmpeg(input)
}

function compressByFfmpeg(input) {
  // ffmpeg 的刻度相反：2 最清晰，31 最糊。82 约等于 4
  const quality = Math.min(31, Math.max(2, Math.round((100 - CONFIG.quality) / 4.5)))
  return new Promise((resolve, reject) => {
    const size = `scale='min(iw,if(gt(iw,ih),${CONFIG.wideWidth},${CONFIG.maxWidth}))':'min(ih,${CONFIG.maxHeight})':force_original_aspect_ratio=decrease`
    const child = spawn(CONFIG.ffmpeg, [
      "-hide_banner", "-loglevel", "error", "-i", "pipe:0", "-frames:v", "1", "-vf", size,
      "-pix_fmt", "yuvj420p", "-q:v", String(quality), "-f", "image2pipe", "-c:v", "mjpeg", "pipe:1",
    ], { windowsHide: true, timeout: 60000 })
    const out = []
    let message = ""
    child.stdout.on("data", d => out.push(d))
    child.stderr.on("data", d => { message = (message + d).slice(-300) })
    child.on("error", reject)
    child.stdin.on("error", () => {}) // ffmpeg 提前退出时会断管道，原因看 close
    child.on("close", code => (code === 0 && out.length ? resolve(Buffer.concat(out)) : reject(new Error(message.trim() || `ffmpeg 退出码 ${code}`))))
    child.stdin.end(input)
  })
}

const imageFile = url => path.join(CACHE_DIR, `${crypto.createHash("md5").update(url).digest("hex")}.jpg`)

async function getImage(url) {
  const file = imageFile(url)
  if (fs.existsSync(file)) {
    fs.utimesSync(file, new Date(), new Date())
    return fs.readFileSync(file)
  }
  const res = await fetch(url, { headers: WEB, signal: AbortSignal.timeout(60000) })
  if (!res.ok) throw new Error(`图片 HTTP ${res.status}`)
  const original = Buffer.from(await res.arrayBuffer())
  const buffer = await compress(original).catch(error => {
    logger.warn(`${TAG} 图片压缩失败，改发原图：${error.message}`)
    return null
  })
  if (!buffer) return original
  fs.mkdirSync(CACHE_DIR, { recursive: true })
  fs.writeFileSync(`${file}.tmp`, buffer)
  fs.renameSync(`${file}.tmp`, file)
  return buffer
}

function cleanImages() {
  try {
    for (const name of fs.readdirSync(CACHE_DIR)) {
      const file = path.join(CACHE_DIR, name)
      if (Date.now() - fs.statSync(file).mtimeMs > CONFIG.imageDays * 86400000) fs.unlinkSync(file)
    }
  } catch { /* 目录还没建 */ }
}

// 每次最多同时处理 2 张，免得几张大图一起占内存
async function loadImages(urls) {
  const out = new Array(urls.length)
  let next = 0
  await Promise.all([0, 1].map(async () => {
    while (next < urls.length) {
      const i = next++
      try { out[i] = segment.image(await getImage(urls[i])) } catch (error) {
        logger.warn(`${TAG} 图片获取失败 ${urls[i]}：${error.message}`)
        out[i] = "（有一张图没取到）"
      }
    }
  }))
  return out
}

/* ---------- 命令 ---------- */

const showDate = time => new Date(time * 1000).toLocaleDateString("zh-CN", { timeZone: "Asia/Shanghai" })
const describe = ({ post, others }, official) => [
  `${post.title}（${showDate(post.time)}）`,
  others.length ? `这篇还写了${others.join("、")}` : "",
  official ? "" : `原帖：https://www.skland.com/article?id=${post.id}`,
].filter(Boolean).join("\n")

export class HuitianArknights extends plugin {
  constructor() {
    super({
      name: "明日方舟干员攻略图",
      dsc: "明日方舟干员攻略图",
      event: "message",
      priority: CONFIG.priority,
      rule: [
        { reg: /^[#/](?:明日)?方舟攻略(?:列表|大全|帮助)?$/, fnc: "list" },
        // 卫戍攻略留给 arknights-plugin
        { reg: /^[#/](?:明日)?方舟\s*(?!卫戍|上传|更新)(\S.*?)\s*攻略\s*(\d{1,2})?$/, fnc: "guide" },
      ],
    })
  }

  // 第一次要翻完作者的全部帖子，先说一声
  async operators() {
    if (missing(readIndex())) await this.reply("第一次使用，正在整理攻略目录，大约要半分钟")
    return getOperators()
  }

  async list() {
    try {
      const { list } = await this.operators()
      await this.reply(`【明日方舟干员攻略】共 ${list.length} 个，新的在前\n${list.map(o => o.name).join("、")}\n\n发 #方舟${list[0]?.name || "莫菲丝"}攻略 查看，后面加数字只看某一位作者`)
    } catch (error) {
      logger.error(`${TAG} 目录获取失败：${error.message}`)
      await this.reply("方舟攻略目录获取失败，请稍后再试")
    }
    return true
  }

  async guide() {
    const [, raw, number] = this.e.msg.match(this.rule[1].reg)
    const lock = `${this.e.self_id}:${this.e.user_id}`
    if (cache.busy.has(lock)) { await this.reply("上一份攻略还在取，请稍等"); return true }
    cache.busy.add(lock)
    try {
      const { find, authors: people } = await this.operators()
      const { name, operator, similar } = find(raw)
      if (!operator) {
        await this.reply(name ? `「${name}」还没有作者做攻略`
          : similar.length ? `「${raw}」有好几个：${similar.join("、")}，请写全名`
            : `没有找到「${raw}」这个干员，发 #方舟攻略 看有哪些攻略`)
        return true
      }
      const guides = getGuides(operator, people)
      const authors = guides.map((g, i) => `${i + 1}. ${g.author}`).join("\n")
      if (number && !guides[number - 1]) {
        await this.reply(`「${operator.name}」只有 ${guides.length} 份攻略：\n${authors}`)
        return true
      }
      // 官方机器人每条消息只能回几次，合并转发也会被拆开，所以一次只发一位作者
      const official = isOfficial(this.e)
      const single = number ? Number(number) - 1 : official || guides.length === 1 ? 0 : -1
      cleanImages()
      const urls = (single >= 0 ? [guides[single]] : guides).flatMap(g => g.posts.flatMap(p => p.images))
      if (urls.some(url => !fs.existsSync(imageFile(url)))) await this.reply(`正在取${operator.name}攻略的图片，第一次大约要半分钟`)
      if (single >= 0) await this.sendOne(operator, guides, single, official)
      else await this.sendAll(operator, guides, authors)
    } catch (error) {
      logger.error(`${TAG} ${this.e.msg} 失败：${error.stack || error.message}`)
      await this.reply("方舟攻略获取失败，请稍后再试")
    } finally { cache.busy.delete(lock) }
    return true
  }

  async sendOne({ name }, guides, index, official) {
    const guide = guides[index]
    const more = guides.length > 1 ? `\n共 ${guides.length} 份，发 #方舟${name}攻略${(index + 1) % guides.length + 1} 看下一份` : ""
    const head = `${name}攻略 ${index + 1}/${guides.length}　作者：${guide.author}${more}`
    if (official) {
      const images = await loadImages(guide.posts.flatMap(p => p.images).slice(0, 4))
      await this.reply([`${head}\n${describe(guide.posts[0], true)}`, ...images.slice(0, 1)])
      for (const image of images.slice(1)) await this.reply(image)
      return
    }
    await this.reply(common.makeForwardMsg(this.e, [head, ...await this.nodes(guide)], `${name}攻略`))
  }

  async sendAll({ name }, guides, authors) {
    const nodes = [`${name}攻略，共 ${guides.length} 份\n${authors}`]
    for (const [i, guide] of guides.entries()) nodes.push(`${i + 1}. 作者：${guide.author}`, ...await this.nodes(guide))
    await this.reply(common.makeForwardMsg(this.e, nodes, `${name}攻略`))
  }

  async nodes(guide) {
    const nodes = []
    for (const found of guide.posts) nodes.push([describe(found), ...await loadImages(found.images)])
    return nodes
  }
}

// 装好后先在后台整理目录，第一次用就不用等
setTimeout(() => {
  if (missing(readIndex())) getIndex().catch(error => logger.warn(`${TAG} 整理目录失败，等用到时再试：${error.message}`))
}, 20000).unref()
