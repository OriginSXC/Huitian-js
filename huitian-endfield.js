/**
 * 终末地攻略与公告图  v1.1.2
 *
 * 数据来自森空岛官方网页，不用登录，也不用申请密钥。
 *
 *   #终末地攻略 / #终末地攻略列表    看有哪些攻略
 *   #终末地佩丽卡攻略               发这个干员的全部攻略（官方机器人只发第 1 位作者的）
 *   #终末地佩丽卡攻略2              只看第 2 位作者的
 *   #终末地公告                     最近 10 条公告（图片）
 *   #终末地公告3 / #终末地公告最新   把某一条公告排成图片，也可以填公告编号
 *   #终末地订阅公告 / #终末地取消订阅公告    有新公告时自动发图到本群，群主、管理员、主人可用
 * 「终末地」也可以写成 zmd。压缩图片优先用 sharp，没有就用 ffmpeg。
 *
 * 公告订阅和 zmd-plugin 共用同一份名单。两个一起用时，把 config/zmd-plugin.yaml 里
 * ann.enableTask 改成 false，免得同一条公告又发文字又发图。
 */
import fs from "node:fs"
import path from "node:path"
import crypto from "node:crypto"
import { spawn } from "node:child_process"
import common from "../../lib/common/common.js"
import puppeteer from "../../lib/puppeteer/puppeteer.js"

const CONFIG = {
  priority: 10,          // 要排在其他「XX攻略」插件前面
  catalogMinutes: 60,    // 攻略目录缓存多久
  // 官方 Wiki 没收录、另外加上的森空岛作者，填个人主页网址里的数字。名字和帖子会自动拉取
  authors: ["1538998963366"],
  imageDays: 14,         // 压缩后的图片保留多久
  maxWidth: 1600,        // 竖图最宽多少像素，原图最大有 4762x8469、17MB
  wideWidth: 2560,       // 横图最宽多少像素，横图字小，压太窄看不清
  maxHeight: 14000,
  quality: 82,           // 图片清晰度 1～100，越大越清晰
  ffmpeg: "ffmpeg",      // 没有 sharp 时用它压缩，两个都没有就直接发原图
  maxText: 1500,         // 每位作者的文字最多发多少字
  annPush: true,         // 是否推送新公告
  annCron: "0 */5 * * * *", // 多久查一次新公告
  annPushMax: 3,         // 一次最多推几张图，再多的只列标题
}

const HOST = "https://zonai.skland.com"
const WEB = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Referer: "https://wiki.skland.com/",
  Origin: "https://wiki.skland.com",
}
const CACHE_DIR = path.join(process.cwd(), "temp/huitian-endfield")
const TAG = "[终末地]"
const VERSION = "1.1.1"

// 图片底部署名
const CREATED_BY = (() => {
  let bot = "Yunzai"
  try {
    const { name = "", version = "" } = JSON.parse(fs.readFileSync(path.join(process.cwd(), "package.json"), "utf8"))
    bot = `${/trss/i.test(name) ? "TRSS-Yunzai" : /miao/i.test(name) ? "Miao-Yunzai" : "Yunzai"} ${version}`.trim()
  } catch { /* 读不到就只写 Yunzai */ }
  return `Created By ${bot} & huitian-endfield.js ${VERSION}`
})()
const cache = (globalThis[Symbol.for("huitian-endfield")] ||= { token: null, catalog: null, busy: new Set(), ann: new Map(), pushing: false, failed: new Map() })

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

async function wiki(api, query) {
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

async function getCatalog() {
  if (cache.catalog && Date.now() - cache.catalog.at < CONFIG.catalogMinutes * 60000) return cache.catalog.groups
  const data = await wiki("/web/v1/wiki/item/catalog", "typeMainId=2")
  const groups = (data?.catalog?.[0]?.typeSub || []).map(sub => ({
    name: sub.name,
    items: (sub.items || []).map(i => ({ id: i.itemId, name: String(i.name || "").replace(/^【玩家攻略】/, "").trim() })),
  })).filter(g => g.items.length)
  if (!groups.length) throw new Error("攻略目录是空的")
  // 干员攻略排最前，重名时优先
  groups.sort((a, b) => (b.name === "干员攻略") - (a.name === "干员攻略"))
  cache.catalog = { groups, at: Date.now() }
  return groups
}

// 官方百科里的干员目录，新干员上线就有。管理员分男女，去掉括号算一个
async function getNames() {
  if (cache.names && Date.now() - cache.names.at < CONFIG.catalogMinutes * 60000) return cache.names.list
  const data = await wiki("/web/v1/wiki/item/catalog", "typeMainId=1&typeSubId=1")
  const items = (data?.catalog || []).flatMap(c => c.typeSub || []).filter(s => s.name === "干员").flatMap(s => s.items || [])
  const list = [...new Set(items.map(i => String(i.name || "").replace(/\s*[(（].*$/, "").trim()).filter(Boolean))]
  if (!list.length) throw new Error("干员目录是空的")
  cache.names = { list, at: Date.now() }
  return list
}

// 另外加上的作者：翻他的帖子，标题是「【明日方舟·终末地】干员名·……攻略」的留下
async function getAuthorPosts(id) {
  const posts = []
  let token = "", name = ""
  for (let page = 0; page < 20; page++) {
    const data = await wiki("/web/v1/user/items", `userId=${id}&pageSize=10&sortType=2${token && `&pageToken=${encodeURIComponent(token)}`}`)
    name ||= data?.list?.[0]?.user?.nickname || ""
    for (const { item } of data?.list || []) {
      const who = /攻略|配装/.test(item?.title) && item.title.match(/^【[^】]*终末地[^】]*】\s*([^·】]+?)\s*·/)?.[1]
      const images = (item?.imageListSlice || []).filter(i => /^https:\/\//.test(i.url || "") && Number(i.width || 999) >= 400).map(i => i.url)
      if (Number(item?.gameId) === 3 && who && images.length) posts.push({ who, images })
    }
    if (!data?.hasMore || !data.pageToken || data.pageToken === token) break
    token = data.pageToken
  }
  return { name, posts }
}

// 按干员归类：「管理员α」「管理员」都算管理员，对不上官方名字的不要
function groupPosts(posts, names) {
  const groups = new Map()
  for (const { who, images } of posts) {
    const name = names.filter(n => who.startsWith(n)).sort((a, b) => b.length - a.length)[0]
    if (name) groups.set(name, [...groups.get(name) || [], ...images])
  }
  return groups
}

// 取不到时用上次的，再没有就当他没发过，不影响 Wiki 里的攻略
async function getAuthors() {
  const saved = (cache.writers ||= new Map())
  const names = await getNames().catch(error => {
    logger.warn(`${TAG} 干员目录获取失败：${error.message}`)
    // 退一步用攻略目录里的名字
    return cache.names?.list || (cache.catalog?.groups || []).flatMap(g => g.items.map(i => i.name))
  })
  return Promise.all(CONFIG.authors.map(async id => {
    let author = saved.get(id)
    if (!author || Date.now() - author.at >= CONFIG.catalogMinutes * 60000) {
      try {
        author = { ...await getAuthorPosts(id), at: Date.now() }
        saved.set(id, author)
      } catch (error) { logger.warn(`${TAG} 作者 ${author?.name || id} 的攻略获取失败：${error.message}`) }
    }
    return { name: author?.name || id, posts: groupPosts(author?.posts || [], names) }
  }))
}

// 新干员可能还没进攻略目录，但作者已经发了，也补进去
async function getGroups() {
  const groups = await getCatalog(), authors = await getAuthors()
  const known = new Set(groups.flatMap(g => g.items.map(i => i.name)))
  const extra = [...new Set(authors.flatMap(a => [...a.posts.keys()]))].filter(name => !known.has(name)).map(name => ({ name }))
  if (!extra.length) return groups
  const main = groups.find(g => g.name === "干员攻略")
  return main
    ? groups.map(g => (g === main ? { ...g, items: [...extra, ...g.items] } : g))
    : [{ name: "干员攻略", items: extra }, ...groups]
}

/* ---------- 正文解析 ---------- */

const plain = block => (block.text?.inlineElements || [])
  .map(el => (typeof el.text === "string" ? el.text : el.text?.text) || el.entry?.name || el.link?.text || "").join("").trim()

// 按正文顺序取出文字和图片，表格里的内容也算
function readDocument(doc) {
  const texts = [], images = []
  const walk = id => {
    const block = doc?.blockMap?.[id]
    if (!block) return
    if (block.kind === "text") { const t = plain(block); if (t) texts.push(t) }
    else if (block.kind === "image") {
      // 太小的是技能图标，单独发出来没有意义
      if (/^https:\/\//.test(block.image?.url || "") && Number(block.image.width || 999) >= 400) images.push(block.image.url)
    } else if (block.kind === "table") {
      const { rowIds = [], columnIds = [], cellMap = {} } = block.table || {}
      for (const r of rowIds) for (const c of columnIds) for (const child of cellMap[`${r}_${c}`]?.childIds || []) walk(child)
    }
  }
  for (const id of doc?.blockIds || []) walk(id)
  return { text: texts.join("\n"), images }
}

async function getGuides(item) {
  const [guides, authors] = await Promise.all([item.id ? getWikiGuides(item) : [], getAuthors()])
  // 排在 Wiki 的后面，原来的编号不变
  return [...guides, ...authors
    .filter(a => a.posts.has(item.name) && !guides.some(g => g.author === a.name))
    .map(a => ({ author: a.name, text: "", images: a.posts.get(item.name) }))]
}

async function getWikiGuides(item) {
  const document = (await wiki("/web/v1/wiki/item/info", `id=${item.id}`))?.item?.document || {}
  const docs = document.documentMap || {}
  const guides = []
  for (const widget of Object.values(document.widgetCommonMap || {})) {
    const tabs = widget.tabList?.length ? widget.tabList : Object.keys(widget.tabDataMap || {}).map(tabId => ({ tabId }))
    for (const tab of tabs) {
      const content = readDocument(docs[widget.tabDataMap?.[tab.tabId]?.content])
      if (content.text || content.images.length) guides.push({ author: String(tab.title || "").trim(), ...content })
    }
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

/* ---------- 公告 ---------- */

const GAME = "gameId=3&cateId=12"
// 和 zmd-plugin 用同样的键，换过来不用重新订阅
const KEY_GROUPS = "Yz:EndUID:Ann:SubGroups"
const keySeen = group => `Yz:EndUID:Ann:SeenIds:${group}`
const escape = text => String(text ?? "").replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
const annLink = id => `https://www.skland.com/article?id=${id}`

function showTime(ts) {
  if (!Number(ts)) return ""
  return new Date(Number(ts) * 1000).toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai", hour12: false, month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  })
}

// 官方一页最多给 10 条
async function getAnnList() {
  const list = (await wiki("/web/v1/home/index", `${GAME}&sortType=2&pageSize=10`))?.list || []
  return list.map(({ item }) => ({
    id: String(item?.id || ""),
    title: String(item?.title || "").trim(),
    time: item?.publishedAtTs || item?.timestamp,
    cover: item?.imageCover?.url || item?.imageListSlice?.[0]?.url || item?.videoListSlice?.[0]?.cover?.url || "",
  })).filter(i => i.id)
}

const annPicture = async url => {
  if (!/^https:\/\//.test(url || "")) return ""
  try {
    const buffer = await getImage(url)
    const type = buffer[0] === 0xff ? "jpeg" : buffer[0] === 0x89 ? "png" : "webp"
    return `data:image/${type};base64,${buffer.toString("base64")}`
  } catch (error) {
    logger.warn(`${TAG} 公告图片获取失败 ${url}：${error.message}`)
    return ""
  }
}

// 按官方的排版顺序把正文转成 HTML
async function annBody(item) {
  const texts = new Map((item.textSlice || []).map(t => [String(t.id), t.c]))
  const images = new Map((item.imageListSlice || []).map(i => [String(i.id), i]))
  const videos = new Map((item.videoListSlice || []).map(v => [String(v.id), v]))
  let blocks = []
  try { blocks = JSON.parse(item.format).data || [] } catch { /* 没有排版信息，走下面的兜底 */ }
  if (!blocks.length) {
    blocks = [
      ...[...texts.keys()].map(id => ({ type: "paragraph", contents: [{ type: "text", contentId: id }] })),
      ...[...images.keys()].map(id => ({ type: "image", imageId: id })),
      ...[...videos.keys()].map(id => ({ type: "video", videoId: id })),
    ]
  }
  // 视频公告的排版里不写视频，补在最前面；没写到的图片补在最后（视频公告里那张就是封面，不重复放）
  const used = new Set(blocks.flatMap(b => [b.imageId, b.videoId]).filter(Boolean).map(String))
  blocks = [
    ...[...videos.keys()].filter(id => !used.has(id)).map(id => ({ type: "video", videoId: id })),
    ...blocks,
    ...[...images.keys()].filter(id => !videos.size && !used.has(id)).map(id => ({ type: "image", imageId: id })),
  ]
  const picture = async (url, video) => {
    const src = await annPicture(url)
    return src ? `<div class="pic${video ? " video" : ""}"><img src="${src}"></div>` : ""
  }
  const html = []
  for (const block of blocks) {
    if (block.type === "image") html.push(await picture(images.get(String(block.imageId))?.url))
    else if (block.type === "video") {
      html.push(await picture(videos.get(String(block.videoId))?.cover?.url, true))
    } else {
      const line = (block.contents || []).map(c => {
        const text = escape(texts.get(String(c.contentId)) ?? "")
        return c.type === "link" ? `<span class="link">${text}</span>` : c.bold ? `<b>${text}</b>` : text
      }).join("")
      html.push(line.trim() ? `<p class="a${Number(block.alignment) || 1}">${line}</p>` : "<br>")
    }
  }
  // 空行最多留一个
  return html.filter(Boolean).filter((h, i, all) => h !== "<br>" || (i && all[i - 1] !== "<br>")).join("\n")
}

const TEMPLATE = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0;padding:0}
body{width:1080px;background:#e8e8e4;font-family:"HarmonyOS Sans SC","Microsoft YaHei","PingFang SC","Noto Sans CJK SC","Noto Sans SC",sans-serif;color:#1d1d1d}
.head{background:#191919;color:#fff;padding:52px 56px 44px;border-bottom:12px solid #fff200}
.tag{display:inline-block;background:#fff200;color:#191919;font-weight:700;font-size:26px;padding:4px 18px;margin-bottom:24px}
h1{font-size:46px;line-height:1.4}
.time{margin-top:18px;font-size:26px;color:#a9a9a9}
.body{margin:36px;padding:44px 48px;background:#fff;font-size:32px;line-height:1.75;word-break:break-word}
.body p{white-space:pre-wrap}.a2{text-align:center}.a3{text-align:right}
.link{color:#8a6d00;text-decoration:underline}
.pic{margin:22px 0;position:relative;text-align:center}.pic img{max-width:100%;display:block;margin:0 auto}
.video:after{content:"视频";position:absolute;left:20px;top:20px;background:#fff200;font-size:26px;font-weight:700;line-height:1;padding:12px 20px}
.row{display:flex;align-items:center;margin:0 36px 20px;background:#fff;min-height:164px}
.row:first-child{margin-top:36px}
.no{width:92px;text-align:center;font-size:42px;font-weight:700;align-self:stretch;display:flex;align-items:center;justify-content:center;background:#fff200}
.thumb{width:236px;height:164px;object-fit:cover;background:#ccc}
.info{flex:1;padding:18px 28px}.info div{font-size:31px;line-height:1.4;font-weight:600}.info span{font-size:24px;color:#888}
.foot{padding:14px 36px 40px;text-align:center;font-size:24px;color:#77776f;line-height:1.6}.by{margin-top:6px;font-weight:700;color:#3a3a36}
</style></head><body><div class="head"><div class="tag">明日方舟：终末地</div><h1>{{title}}</h1><div class="time">{{time}}</div></div>
{{@body}}<div class="foot">{{foot}}<div class="by">{{by}}</div></div></body></html>`

async function draw(saveId, data) {
  // 云崽会缓存模板，文件名带上内容摘要，改了样式马上生效
  const tplFile = path.join(CACHE_DIR, `ann-${crypto.createHash("md5").update(TEMPLATE).digest("hex").slice(0, 8)}.html`)
  if (!fs.existsSync(tplFile)) {
    fs.mkdirSync(CACHE_DIR, { recursive: true })
    fs.writeFileSync(tplFile, TEMPLATE)
  }
  const image = await puppeteer.screenshot("huitian-endfield", { tplFile, saveId, imgType: "jpeg", quality: 88, by: CREATED_BY, ...data })
  if (!image) throw new Error("公告图片生成失败")
  return image
}

async function drawAnn(id) {
  const item = (await wiki("/web/v1/item", `id=${id}`))?.item
  if (!item?.id) throw new Error("没有这条公告")
  const key = `${item.id}:${item.latestEditAtTs || item.updatedAtTs || ""}`
  if (!cache.ann.has(key)) {
    const image = await draw(`ann-${item.id}`, {
      title: String(item.title || "").trim() || "终末地公告",
      time: showTime(item.publishedAtTs || item.timestamp),
      body: `<div class="body">${await annBody(item)}</div>`,
      foot: `森空岛官方公告 · 编号 ${item.id}`,
    })
    cache.ann.set(key, image)
    if (cache.ann.size > 20) cache.ann.delete(cache.ann.keys().next().value)
  }
  return { id: String(item.id), title: String(item.title || ""), image: cache.ann.get(key), video: !!item.videoListSlice?.length }
}

async function drawAnnList(list) {
  const rows = await Promise.all(list.map(async (item, i) => {
    // 用官方的小图就够了
    const cover = item.cover && await annPicture(`${item.cover.split("?")[0]}?x-oss-process=style/halfScreen`)
    return `<div class="row"><div class="no">${i + 1}</div>${cover ? `<img class="thumb" src="${cover}">` : "<div class=\"thumb\"></div>"}<div class="info"><div>${escape(item.title)}</div><span>${showTime(item.time)}</span></div></div>`
  }))
  return draw("ann-list", { title: "官方公告", time: `最近 ${list.length} 条`, body: `<div>${rows.join("")}</div>`, foot: "发 #终末地公告1 看第 1 条的全文" })
}

const annText = ann => `${ann.video ? "看视频" : "原文"}：${annLink(ann.id)}`

// 找到这个群属于哪个机器人；没上线或不在群里时返回空，等下次再推
function findGroup(id) {
  const info = Bot.gl?.get(id) || Bot.gl?.get(Number(id))
  if (!info) return null
  return { target: Bot.pickGroup(info.group_id ?? id), official: isOfficial({ bot: Bot[info.bot_id] }) }
}

// 有的适配器发送失败不抛错，只在返回值里写 error
async function sendTo(target, message) {
  const result = await target.sendMsg(message)
  const error = [].concat(result?.error || [])[0]
  if (error) throw error
  if (!result) throw new Error("没有返回结果")
}

async function pushAnn() {
  if (!CONFIG.annPush || cache.pushing) return
  cache.pushing = true
  try {
    const groups = await redis.sMembers(KEY_GROUPS)
    if (!groups?.length) return
    const list = await getAnnList()
    if (!list.length) return
    for (const group of groups) {
      const saved = await redis.get(keySeen(group))
      const seen = saved ? JSON.parse(saved).map(String) : []
      const save = ids => redis.set(keySeen(group), JSON.stringify([...new Set([...ids, ...seen])].slice(0, 200)))
      // 第一次订阅，只记下现有的，不补发
      if (!seen.length) { await save(list.map(i => i.id)); continue }
      const fresh = list.filter(i => !seen.includes(i.id)).reverse()
      if (!fresh.length) continue
      const found = findGroup(group)
      if (!found) continue
      const { target, official } = found
      try {
        for (const item of fresh.slice(-CONFIG.annPushMax)) {
          const ann = await drawAnn(item.id)
          await sendTo(target, official ? ann.image : [ann.image, annText(ann)])
          await save([item.id])
          seen.push(item.id)
        }
        const rest = fresh.slice(0, -CONFIG.annPushMax)
        if (rest.length) await sendTo(target, `另外还有 ${rest.length} 条终末地公告：\n${rest.map(i => i.title).join("\n")}\n发 #终末地公告 查看`)
        await save(fresh.map(i => i.id))
        cache.failed.delete(group)
        logger.mark(`${TAG} 已向群 ${group} 推送 ${fresh.length} 条公告`)
      } catch (error) {
        const times = (cache.failed.get(group) || 0) + 1
        cache.failed.set(group, times)
        logger.warn(`${TAG} 群 ${group} 公告推送失败（第 ${times} 次）：${error?.message || error}`)
        // 连续 3 次发不出去就跳过这几条，免得一直重试
        if (times >= 3) { await save(fresh.map(i => i.id)); cache.failed.delete(group) }
      }
    }
  } catch (error) {
    logger.warn(`${TAG} 检查新公告失败：${error?.message || error}`)
  } finally { cache.pushing = false }
}

/* ---------- 命令 ---------- */

// 装了 zmd-plugin 的话，借它的别名表认外号
async function resolveAlias(name) {
  try {
    const { resolveAliasEntry } = await import("../zmd-plugin/model/alias.js")
    const hit = await resolveAliasEntry(name)
    return hit?.entry?.name || hit?.key || ""
  } catch { return "" }
}

// 角色先看消息自带的，机器人缓存的群成员资料可能是旧的；两边都没有就当普通群员
function canManage(e) {
  if (e.isMaster) return true
  const role = e.sender?.role
  return role ? ["owner", "admin"].includes(role) : !!(e.member?.is_owner || e.member?.is_admin)
}

export class HuitianEndfield extends plugin {
  constructor() {
    super({
      name: "终末地攻略公告图",
      dsc: "终末地攻略和公告图",
      event: "message",
      priority: CONFIG.priority,
      rule: [
        { reg: /^[#/](?:终末地|zmd)攻略(?:列表|大全|帮助)?$/i, fnc: "list" },
        { reg: /^[#/](?:终末地|zmd)\s*(?!上传)(\S.*?)\s*攻略\s*(\d{1,2})?$/i, fnc: "guide" },
        { reg: /^[#/](?:终末地|zmd)公告(?:列表)?$/i, fnc: "annList" },
        { reg: /^[#/](?:终末地|zmd)(?:最新公告|公告最新|公告\s*(\d{1,12}))$/i, fnc: "annDetail" },
        // 不带 # 的也接住，否则会落到 zmd-plugin，它不检查权限，改的又是同一份名单
        { reg: /^[#/]?(?:终末地|zmd)(取消)?订阅公告$/i, fnc: "annSubscribe" },
      ],
    })
    this.task = { name: "终末地公告图推送", cron: CONFIG.annCron, fnc: () => pushAnn(), log: false }
  }

  async list() {
    let groups
    try { groups = await getGroups() } catch (error) {
      logger.error(`${TAG} 目录获取失败：${error.message}`)
      await this.reply("终末地攻略目录获取失败，请稍后再试")
      return true
    }
    await this.reply([
      ...groups.map(g => `【${g.name}】\n${g.items.map(i => i.name).join("、")}`),
      "发 #终末地佩丽卡攻略 查看，后面加数字只看某一位作者，例如 #终末地佩丽卡攻略2",
    ].join("\n\n"))
    return true
  }

  async guide() {
    const [, raw, number] = this.e.msg.match(this.rule[1].reg)
    const lock = `${this.e.self_id}:${this.e.user_id}`
    if (cache.busy.has(lock)) { await this.reply("上一份攻略还在取，请稍等"); return true }
    cache.busy.add(lock)
    try {
      const groups = await getGroups()
      const group = groups.find(g => g.name === `${raw}攻略` && raw !== "干员")
      if (group) {
        await this.reply(`【${group.name}】\n${group.items.map(i => i.name).join("、")}\n\n发 #终末地${group.items[0].name}攻略 这样的格式查看`)
        return true
      }
      const items = groups.flatMap(g => g.items)
      const pick = n => n && (items.find(i => i.name === n) || items.find(i => i.name.includes(n)))
      const item = pick(raw) || pick(await resolveAlias(raw))
      if (!item) {
        await this.reply(`没有找到「${raw}」的终末地攻略，发 #终末地攻略 看有哪些`)
        return true
      }
      const guides = await getGuides(item)
      if (!guides.length) { await this.reply(`「${item.name}」的攻略还没有内容`); return true }
      const authors = guides.map((g, i) => `${i + 1}. ${g.author || "官方 Wiki"}`).join("\n")
      if (number && !guides[number - 1]) {
        await this.reply(`「${item.name}」只有 ${guides.length} 份攻略：\n${authors}`)
        return true
      }
      // 官方机器人每条消息只能回几次，合并转发也会被拆开，所以一次只发一位作者
      const official = isOfficial(this.e)
      const single = number ? Number(number) - 1 : official || guides.length === 1 ? 0 : -1
      cleanImages()
      const urls = (single >= 0 ? [guides[single]] : guides).flatMap(g => g.images)
      if (urls.some(url => !fs.existsSync(imageFile(url)))) await this.reply(`正在取${item.name}攻略的图片，第一次大约要半分钟`)
      if (single >= 0) await this.sendOne(item, guides, single, official)
      else await this.sendAll(item, guides, authors)
    } catch (error) {
      logger.error(`${TAG} ${this.e.msg} 失败：${error.stack || error.message}`)
      await this.reply("终末地攻略获取失败，请稍后再试")
    } finally { cache.busy.delete(lock) }
    return true
  }

  async annList() {
    try {
      const list = await getAnnList()
      if (!list.length) throw new Error("公告列表是空的")
      await this.reply(await drawAnnList(list))
    } catch (error) {
      logger.error(`${TAG} 公告列表失败：${error.message}`)
      await this.reply("终末地公告获取失败，请稍后再试")
    }
    return true
  }

  async annDetail() {
    const number = this.e.msg.match(/(\d+)$/)?.[1]
    try {
      let id = number
      if (!number || Number(number) <= 10) {
        const list = await getAnnList()
        id = list[Number(number || 1) - 1]?.id
        if (!id) { await this.reply(`只有最近 ${list.length} 条公告`); return true }
      }
      const ann = await drawAnn(id)
      // 官方机器人不让发网址
      await this.reply(isOfficial(this.e) ? ann.image : [ann.image, annText(ann)])
    } catch (error) {
      logger.error(`${TAG} ${this.e.msg} 失败：${error.message}`)
      await this.reply("这条终末地公告获取失败，请确认编号，或稍后再试")
    }
    return true
  }

  async annSubscribe() {
    if (!this.e.isGroup) { await this.reply("请在群里发送"); return true }
    if (!canManage(this.e)) { await this.reply("只有群主、管理员或主人可以设置公告推送"); return true }
    const group = String(this.e.group_id)
    if (this.e.msg.includes("取消")) {
      await redis.sRem(KEY_GROUPS, group)
      await this.reply("已取消，本群不再推送终末地公告")
    } else {
      await redis.sAdd(KEY_GROUPS, group)
      await this.reply("已订阅，有新的终末地公告会自动发图到本群")
    }
    return true
  }

  text(guide) {
    const { text } = guide
    // 图片攻略常带一两个字的占位文字，不发
    if (text.length < 10) return ""
    return text.length > CONFIG.maxText ? `${text.slice(0, CONFIG.maxText)}……` : text
  }

  async sendOne(item, guides, index, official) {
    const guide = guides[index]
    const images = await loadImages(guide.images)
    const more = guides.length > 1 ? `\n共 ${guides.length} 份，发 #终末地${item.name}攻略${(index + 1) % guides.length + 1} 看下一份` : ""
    const head = `${item.name}攻略 ${index + 1}/${guides.length}　作者：${guide.author || "官方 Wiki"}${more}`
    const body = this.text(guide)
    if (body && !official) {
      await this.reply(common.makeForwardMsg(this.e, [head, body, ...images], `${item.name}攻略`))
      return
    }
    await this.reply([head, ...images.slice(0, 1)])
    for (const image of images.slice(1, official ? 4 : undefined)) await this.reply(image)
  }

  async sendAll(item, guides, authors) {
    const nodes = [`${item.name}攻略，共 ${guides.length} 份\n${authors}`]
    for (const [i, guide] of guides.entries()) {
      const body = this.text(guide)
      nodes.push([`${i + 1}. 作者：${guide.author || "官方 Wiki"}${body ? `\n${body}` : ""}`, ...await loadImages(guide.images)])
    }
    await this.reply(common.makeForwardMsg(this.e, nodes, `${item.name}攻略`))
  }
}
