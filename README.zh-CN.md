# R2 WebDAV

中文 | [English](./README.md)

[![部署到 Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Yanren1225/r2-webdav)

一个运行在 Cloudflare Workers 上、使用 Cloudflare R2 存储的 WebDAV 服务。

## 功能

- 使用 Cloudflare R2 存储文件
- 使用 Basic Auth 认证
- 从 Workers 环境变量密钥读取 WebDAV 用户名和密码
- 初次上传时自动创建缺失的父目录，例如 `PUT /a/b/file.txt` 会创建 `a/` 和 `a/b/`
- 目录统一使用以 `/` 结尾的 0 字节 R2 对象表示
- 统一处理文件和目录的结尾斜杠
- 支持 `OPTIONS`、`PROPFIND`、`GET`、`HEAD`、`PUT`、`DELETE`、`MKCOL`、`MOVE`、`COPY`

## 配置

`wrangler.toml` 默认 R2 绑定为：

```toml
[[r2_buckets]]
binding = "BUCKET"
bucket_name = "webdav"
```

如果你的 R2 bucket 名称不同，修改 `bucket_name`。

设置 WebDAV 用户名和密码：

```bash
wrangler secret put WEBDAV_USERNAME
wrangler secret put WEBDAV_PASSWORD
```

本地开发可创建 `.dev.vars`：

```dotenv
WEBDAV_USERNAME=your-user
WEBDAV_PASSWORD=your-password
```

## 本地开发

```bash
npm install
npm run dev
```

默认本地开发使用 Miniflare 的本地 R2 存储，不会写入真实 Cloudflare R2 bucket，除非你使用 Wrangler 的 remote bindings。

## 部署

```bash
npm run deploy
```

## Cloudflare 一键部署

Cloudflare 一键部署按钮使用这个仓库：

```text
https://github.com/Yanren1225/r2-webdav
```

## 客户端

WebDAV 地址使用 Worker URL，例如：

```text
https://r2-webdav.your-subdomain.workers.dev/
```

认证方式选择 Basic Auth，用户名和密码使用 `WEBDAV_USERNAME`、`WEBDAV_PASSWORD`。

## 路径规则

- 文件路径不能以 `/` 结尾，例如 `/dir/file.txt`
- 目录路径推荐以 `/` 结尾，例如 `/dir/`
- `PROPFIND /dir` 和 `PROPFIND /dir/` 都会按目录识别
- 上传文件时会自动创建缺失的父目录对象
