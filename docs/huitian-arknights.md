# 明日方舟干员攻略图（huitian-arknights）

[← 返回工具列表](../README.md) ｜ [查看源码](../huitian-arknights.js)

发干员名字，回复森空岛作者画的培养攻略图：技能专精、模组和搭配。新干员的攻略发出来后，一小时内就能查到。

## 描述

内容来自森空岛网页，**不用登录，也不用申请密钥**。干员名单从森空岛的官方干员图鉴自动拉取，不用手动更新。每份攻略都带作者名、发布日期和原帖链接。

目前收录这几位作者：在修铁钳号、年宝龙泡泡、十三天天；他们都没做过的干员，再用克林霉喵的。近一年新出的六星比较全，更早的六星大部分有，五星和四星只有几个。

## 指令

`方舟` 也可以写成 `明日方舟`，指令前要带 `#`。

| 指令 | 说明 |
|---|---|
| `#方舟攻略` | 看有哪些干员 |
| `#方舟莫菲丝攻略` | 合并转发这个干员的全部攻略 |
| `#方舟莫菲丝攻略2` | 只看第 2 位作者的 |

## 适用条件

- **TRSS-Yunzai**。Miao-Yunzai 没有测试过
- 压缩图片要有 **sharp** 或 **ffmpeg**，有一个就行。优先用 sharp，没有就用 ffmpeg；两个都没有也能用，但会直接发原图，可能很慢或发不出去

> QQ 官方机器人对每条消息的回复次数有限制，也不能发网址，所以一次只发一位作者的（最多 4 张图），不带原帖链接。

## 安装

在 **云崽根目录** 执行：

```bash
# GitHub（推荐）
curl -L -o "./plugins/example/huitian-arknights.js" "https://raw.githubusercontent.com/OriginSXC/Huitian-js/main/huitian-arknights.js"

# jsDelivr 加速（连不上 GitHub 时用，刚发布的更新可能晚半天左右）
curl -L -o "./plugins/example/huitian-arknights.js" "https://cdn.jsdelivr.net/gh/OriginSXC/Huitian-js@main/huitian-arknights.js"
```

也可以打开 [huitian-arknights.js](../huitian-arknights.js)，下载后放进 `plugins/example`。保存后自动加载，不用重启。

**停用**：删掉这个文件，再重启云崽。

## 和 arknights-plugin 一起用

装了 [arknights-plugin](https://github.com/gxy12345/arknights-plugin) 的话，可以直接用它的干员别名，比如 `#方舟推王攻略`。`#方舟卫戍攻略` 仍由它回复，两边不冲突。

## 设置

在文件开头的 `CONFIG` 里改，保存后生效：

| 名称 | 默认 | 说明 |
|---|---|---|
| `authors` | 上面 3 位 | 森空岛作者，填个人主页网址里的数字，按顺序发。作者名和帖子自动拉取 |
| `backups` | 克林霉喵 | 上面几位都没做的干员才用的作者，填法一样 |
| `indexMinutes` | `60` | 多少分钟查一次新帖和新干员 |
| `maxWidth` | `1600` | 竖图最宽多少像素 |
| `wideWidth` | `2560` | 横图最宽多少像素 |
| `quality` | `82` | 图片清晰度 1～100，越大越清晰 |
| `imageDays` | `14` | 图片缓存多少天，存放在 `temp/huitian-arknights` |
| `ffmpeg` | `ffmpeg` | 没有 sharp 时才用到；不在 PATH 里就填完整路径 |

## 常见问题

* **有的图是另一个干员**：卡池轮换的攻略一篇写两个干员，作者偶尔会把顺序写反，所以两张都发，并注明还写了谁。
* **攻略比较旧**：看标题后面的日期，老干员可能只有一两年前的攻略，没算后来的模组。
* **想再加别的作者**：帖子标题要像 `「莫菲丝」培养专精推荐一图流` 这样，才能认出是哪个干员。简称和个别错字能自动对上官方名字。
* **第一次查比较慢**：装好约 20 秒后会在后台整理目录，大约半分钟；每个干员第一次查还要下载图片。之后有缓存，很快。
* **接口失效**：森空岛网页改版后可能用不了，请提 [issue](https://github.com/OriginSXC/Huitian-js/issues)，注意去掉群号、QQ 号等信息。

## 声明

本工具与鹰角网络、森空岛没有关联。游戏图片和攻略的版权归各自的权利人和作者所有。
