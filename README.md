<div align="center">

# Huitian-video-compress

**TRSS-Yunzai** 大视频自动压缩插件（单文件 JS）  
**视频太大或群文件已满发不出去时，自动压到 30MB 以内重发**

[![license](https://img.shields.io/github/license/OriginSXC/Huitian-video-compress)](./LICENSE)
![node](https://img.shields.io/badge/node-%3E%3D18-brightgreen)
[![stars](https://img.shields.io/github/stars/OriginSXC/Huitian-video-compress?style=flat)](https://github.com/OriginSXC/Huitian-video-compress/stargazers)
[![issues](https://img.shields.io/github/issues/OriginSXC/Huitian-video-compress)](https://github.com/OriginSXC/Huitian-video-compress/issues)

</div>

## 描述

QQ 官方机器人往群里发超过 30MB 的视频时，QQ 会把它算作群文件。如果这个群的群文件不能再传，就会报 `40093003 群文件超过上限`，视频发不出来，群里也没有任何提示。

本插件会在这种时候把视频压到 30MB 以内再发一次。抖音、B站等视频解析插件不用改，装上就生效。

其他账号（OneBot v11、KOOK 等）因为视频太大而发送失败时，也会压缩重发。

## 功能一览

- ✅ **先发原视频**：发得出去就不压，群文件正常的群仍是原画质
- ✅ **回复和推送都管**：群聊、私聊、指令回复、定时推送都会处理
- ✅ **群文件改发视频**：视频被其他插件改成“上传群文件”又失败时，压缩后当视频发
- ✅ **不会重复发送**：发送超时的不重发，因为视频可能其实已经发出去了
- ✅ **不抢资源**：一次只压一个，Linux / macOS 上以低优先级运行
- ✅ **没有指令，不用配置**：放进 `plugins/example` 即可，保存后自动重载

## 适用条件

- **TRSS-Yunzai**。Miao-Yunzai 的发送方式不同，暂不支持
- 系统装有 **ffmpeg**（含 ffprobe），并且带 libx264

| 账号 | 什么时候压缩 |
|---|---|
| QQ 官方机器人（[QQBot-Plugin dndss 版](https://github.com/dndss/Yunzai-QQBot-Plugin)） | QQ 返回 `40093003 群文件超过上限` |
| NapCat、OneBot v11、KOOK 等其他账号 | 发送失败，并且报错是文件太大、空间不足或富媒体上传失败 |

> - 官方机器人在真实的群里验证过；其他账号目前只用模拟的发送失败测试过。
> - 官方机器人的其他适配器没有同样的上传模块，不会生效。

## 安装

在 **云崽根目录** 执行：

```bash
curl -L -o "./plugins/example/huitian-video-compress.js" "https://raw.githubusercontent.com/OriginSXC/Huitian-video-compress/main/huitian-video-compress.js"
```

也可以打开 [huitian-video-compress.js](./huitian-video-compress.js)，下载后放进 `plugins/example`。

没有 ffmpeg 的话先安装，例如 Debian / Ubuntu：

```bash
sudo apt install ffmpeg
```

ffmpeg 不在 PATH 里时，修改文件开头的 `FFMPEG` 和 `FFPROBE`，填完整路径。

**停用**：删掉这个文件，再重启云崽。

## 压缩效果

画质由时长决定，视频越长越模糊，横竖屏比例不变：

| 时长 | 压缩后的长边 |
|---|---|
| 约 3 分半以内 | 1280 |
| 约 3 分半到 8 分钟 | 854 |
| 约 8 到 21 分钟 | 640 |
| 更长 | 不压缩，按原来的失败处理 |

参考：4 核 ARM 服务器上，一段 6 分钟、37MB 的 720p 视频压到 28MB，用了约 1 分钟。

## 常见问题

* **怎么知道有没有生效**：看云崽日志里 `[大视频压缩]` 开头的内容，会写明压缩前后的大小和用时。
* **视频还是没发出来**：以下情况不处理：30MB 以内的视频、超时、禁言、掉线、网址形式的视频、合并转发里的视频。
* **报错是文件太大，却没有压缩**：可能是这种报错的说法还没收录，请带上报错内容提 [issue](https://github.com/OriginSXC/Huitian-video-compress/issues)，注意去掉群号、QQ 号等信息。

## 测试

```bash
npm test
```

需要 ffmpeg，会在临时目录里生成测试视频并模拟各种发送失败，不连接 QQ。

## 免责声明

* **开源性质**：Huitian-video-compress 为永久免费项目，基于 **MIT License** 协议向公众开放。
* **使用风险**：能否发出仍取决于 QQ 等平台的限制，不保证每个视频都能送达。
