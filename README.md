<div align="center">

# Huitian-js

**回天系列 Yunzai 单 JS 小工具合集**  
**一个文件一个功能，用哪个下哪个**

[![license](https://img.shields.io/github/license/OriginSXC/Huitian-js)](./LICENSE)
[![stars](https://img.shields.io/github/stars/OriginSXC/Huitian-js?style=flat)](https://github.com/OriginSXC/Huitian-js/stargazers)
[![issues](https://img.shields.io/github/issues/OriginSXC/Huitian-js)](https://github.com/OriginSXC/Huitian-js/issues)

</div>

## 工具列表

| 名称 | 功能 | 适用 | 需要 | 源码 |
|---|---|---|---|---|
| [大视频自动压缩](./docs/huitian-video-compress.md) | 视频太大或群文件已满发不出去时，自动压到 30MB 以内重发 | TRSS-Yunzai | ffmpeg | [huitian-video-compress.js](./huitian-video-compress.js) |
| [终末地攻略与公告图](./docs/huitian-endfield.md) | 查终末地干员攻略，把官方公告排成图片，新公告自动发到群里，不用登录 | TRSS-Yunzai | sharp 或 ffmpeg | [huitian-endfield.js](./huitian-endfield.js) |
| [明日方舟干员攻略图](./docs/huitian-arknights.md) | 发干员名字，回复森空岛作者画的培养攻略图，新干员也能查，不用登录 | TRSS-Yunzai | sharp 或 ffmpeg | [huitian-arknights.js](./huitian-arknights.js) |

点名称看详细说明。

## 安装

在 **云崽根目录** 执行，把两处 `文件名.js` 换成要用的文件名：

```bash
# GitHub（推荐，更新最及时）
curl -L -o "./plugins/example/文件名.js" "https://raw.githubusercontent.com/OriginSXC/Huitian-js/main/文件名.js"

# jsDelivr 加速（连不上 GitHub 时用）
curl -L -o "./plugins/example/文件名.js" "https://cdn.jsdelivr.net/gh/OriginSXC/Huitian-js@main/文件名.js"
```

> jsDelivr 有缓存，刚发布的更新可能要晚半天左右才能下到。如果这个地址也慢，可以把 `cdn.jsdelivr.net` 换成 `fastly.jsdelivr.net` 或 `cdn.jsdmirror.com`。

也可以在上面的列表里打开源码，下载后放进 `plugins/example`。

- **更新**：重新下载覆盖原文件。如果改过文件开头的设置，记得先备份。
- **停用**：删掉文件，再重启云崽。

> 建议按需下载单个文件。把整个仓库克隆到 `plugins` 里，云崽会把里面的 JS 全部加载。

## 反馈

遇到问题请提 [issue](https://github.com/OriginSXC/Huitian-js/issues)，写明是哪个工具，并附上日志，注意去掉群号、QQ 号等信息。

## 回天系列插件

- [Huitian-daily](https://github.com/OriginSXC/Huitian-daily)：回天日报
- [Huitian-mini](https://github.com/OriginSXC/Huitian-mini)：早报、摸鱼日历、随机图等功能合集
- [Huitian-offline-alert](https://github.com/OriginSXC/Huitian-offline-alert)：账号掉线提醒

## 免责声明

* **开源性质**：Huitian-js 为永久免费项目，基于 **MIT License** 协议向公众开放。
* **使用风险**：实际效果取决于云崽、适配器和各平台的限制，不保证在每个环境都能正常工作。
