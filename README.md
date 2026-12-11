# 成都 AI 盲盒饭局 · 对外报名站

一桌六人的陌生人饭局对外报名站：落地页介绍 + 报名表单（计划书附录 A 十题 + 手机号 + 微信号）+ 管理页看名单、导出 CSV 导入配桌台。

零依赖 Node.js（只用内置模块），无构建步骤，一个服务同时提供静态页和 API。

## 本地运行

```bash
cd ai-manghe-signup
ADMIN_PASS=你自己定的管理口令 node server.js
# 打开 http://localhost:3000 报名页
# 打开 http://localhost:3000/admin 管理页
```

不设 `ADMIN_PASS` 也能跑报名页，但管理页禁用（登录会提示未启用）。

## 环境变量

| 变量 | 必填 | 说明 |
|---|---|---|
| `PORT` | 否 | 监听端口，默认 `3000`。托管平台一般会自动注入。 |
| `ADMIN_PASS` | 管理页需要 | 管理口令。未设置时 `/admin` 登录和管理接口全部禁用并提示。 |
| `DATA_PATH` | 否 | 数据 JSON 文件路径，默认项目目录下 `data.json`。 |

## 页面与接口

- `GET /` 落地页 + 报名表单（手机优先）
- `POST /api/signup` 提交报名；同一手机号重复提交会更新原记录，不新增
- `GET /admin` 管理页（口令登录，cookie session，12 小时有效）
- `GET /api/admin/signups` 报名列表 + 人数/性别分布（需登录）
- `GET /api/admin/export.csv` 导出 CSV（需登录），列名与配桌台导入字段一致：昵称,年龄段,性别,桌型,话题,回避项,职业方向,书或剧,第一次参加,所在区,手机号,微信号,报名时间
- `DELETE /api/admin/signups/:id` 删除单条（需登录）
- `GET /health` 健康检查，返回 `{ok, signups, adminEnabled}`

## 数据与备份（重要）

- 报名数据存在 `DATA_PATH` 指向的 JSON 文件（默认 `./data.json`），写入是原子替换，不易写坏。
- **免费托管（如 Render 免费档）重启/重新部署可能清掉本地文件，数据会丢。**
- 应对办法：每场活动前、以及有人报名后，定期到 `/admin` 导出 CSV 备份到自己电脑；CSV 可直接导入配桌台。长期稳定运营后再考虑挂持久盘或换数据库。

## 部署说明（通用）

任何能跑 Node 的地方都行，不需要构建：

1. 把本目录推到代码托管（如 GitHub 私有仓库）。
2. 新建 Web Service，构建命令留空（或 `npm install`，无依赖会很快结束），启动命令 `node server.js`。
3. 在平台环境变量里设置 `ADMIN_PASS`（强口令，不要写进代码）；`PORT` 由平台注入时不用管。
4. 部署后访问 `/health` 确认 `ok:true`，再打开首页试提交一条、进 `/admin` 导出 CSV 验证。
5. 注意免费档冷启动约几十秒、重启清数据的提醒见上节。

## 安全措施

- 报名接口限流（同 IP 10 分钟 20 次）、请求体大小限制、字段长度限制与枚举校验、手机号格式校验。
- 管理登录限流（同 IP 10 分钟 10 次）、口令恒定时间比较、session cookie HttpOnly + SameSite=Lax。
- 管理列表输出转义 + 页面 textContent 渲染，防 XSS；CSV 导出防公式注入并带 BOM（Excel 中文不乱码）。

## 文件清单

```
ai-manghe-signup/
├── server.js          # 全部后端（静态页 + API + 数据存取）
├── package.json       # 仅声明启动命令与 Node 版本，无依赖
├── public/
│   ├── index.html     # 落地页 + 报名表单
│   └── admin.html     # 管理页
├── README.md
└── SMOKE.md           # 本地冒烟验证结果
```
