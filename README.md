# R2 WebDAV

[中文](./README.zh-CN.md) | English

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Yanren1225/r2-webdav)

A WebDAV service backed by Cloudflare R2 and running on Cloudflare Workers.

## Features

- Stores files in Cloudflare R2
- Uses Basic Auth
- Reads WebDAV credentials from Workers environment secrets
- Automatically creates missing parent directories on first upload, for example `PUT /a/b/file.txt` creates `a/` and `a/b/`
- Represents directories as zero-byte R2 objects with keys ending in `/`
- Handles trailing slashes consistently for files and directories
- Supports `OPTIONS`, `PROPFIND`, `GET`, `HEAD`, `PUT`, `DELETE`, `MKCOL`, `MOVE`, and `COPY`

## Configuration

The default R2 binding in `wrangler.toml` is:

```toml
[[r2_buckets]]
binding = "BUCKET"
bucket_name = "webdav"
```

Change `bucket_name` if your R2 bucket uses another name.

Set the WebDAV username and password:

```bash
wrangler secret put WEBDAV_USERNAME
wrangler secret put WEBDAV_PASSWORD
```

For local development, create `.dev.vars`:

```dotenv
WEBDAV_USERNAME=your-user
WEBDAV_PASSWORD=your-password
```

## Development

```bash
npm install
npm run dev
```

Local development uses Miniflare's local R2 storage by default. It does not write to your real Cloudflare R2 bucket unless you run Wrangler with remote bindings.

## Deploy

```bash
npm run deploy
```

## One-Click Deploy

The Cloudflare deploy button uses this repository:

```text
https://github.com/Yanren1225/r2-webdav
```

## Client

Use your Worker URL as the WebDAV endpoint, for example:

```text
https://r2-webdav.your-subdomain.workers.dev/
```

Use Basic Auth with `WEBDAV_USERNAME` and `WEBDAV_PASSWORD`.

## Path Rules

- File paths must not end with `/`, for example `/dir/file.txt`
- Directory paths should end with `/`, for example `/dir/`
- Both `PROPFIND /dir` and `PROPFIND /dir/` are recognized as directory access
- Uploading a file automatically creates missing parent directory objects
