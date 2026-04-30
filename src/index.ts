export interface Env {
  BUCKET: R2Bucket;
  WEBDAV_USERNAME: string;
  WEBDAV_PASSWORD: string;
}

const DAV_HEADERS = {
  DAV: "1, 2",
  Allow: "OPTIONS, PROPFIND, GET, HEAD, PUT, DELETE, MKCOL, MOVE, COPY",
  "MS-Author-Via": "DAV",
};

type PathInfo = {
  href: string;
  key: string;
  isRoot: boolean;
  hasTrailingSlash: boolean;
};

type DavEntry = {
  href: string;
  key: string;
  isCollection: boolean;
  size: number;
  uploaded?: Date;
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (!isAuthenticated(request, env)) {
      return new Response("Unauthorized", {
        status: 401,
        headers: {
          "WWW-Authenticate": 'Basic realm="R2 WebDAV"',
        },
      });
    }

    const path = parsePath(request.url);

    try {
      switch (request.method) {
        case "OPTIONS":
          return new Response(null, { status: 204, headers: DAV_HEADERS });
        case "PROPFIND":
          return handlePropfind(request, env, path);
        case "GET":
          return handleGet(env, path, false);
        case "HEAD":
          return handleGet(env, path, true);
        case "PUT":
          return handlePut(request, env, path);
        case "DELETE":
          return handleDelete(env, path);
        case "MKCOL":
          return handleMkcol(env, path);
        case "MOVE":
          return handleMoveCopy(request, env, path, true);
        case "COPY":
          return handleMoveCopy(request, env, path, false);
        default:
          return new Response("Method Not Allowed", { status: 405, headers: DAV_HEADERS });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Internal Server Error";
      return new Response(message, { status: 500 });
    }
  },
};

function isAuthenticated(request: Request, env: Env): boolean {
  const expectedUser = env.WEBDAV_USERNAME;
  const expectedPass = env.WEBDAV_PASSWORD;
  if (!expectedUser || !expectedPass) return false;

  const header = request.headers.get("Authorization");
  if (!header?.startsWith("Basic ")) return false;

  let decoded = "";
  try {
    decoded = atob(header.slice(6));
  } catch {
    return false;
  }

  const separator = decoded.indexOf(":");
  if (separator < 0) return false;

  const username = decoded.slice(0, separator);
  const password = decoded.slice(separator + 1);
  return timingSafeEqual(username, expectedUser) && timingSafeEqual(password, expectedPass);
}

function timingSafeEqual(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  const length = Math.max(left.length, right.length);
  let diff = left.length ^ right.length;

  for (let i = 0; i < length; i++) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }

  return diff === 0;
}

function parsePath(url: string, base?: string): PathInfo {
  const { pathname } = new URL(url, base);
  const hasTrailingSlash = pathname.endsWith("/");
  const segments = pathname
    .split("/")
    .filter(Boolean)
    .map((part) => decodeURIComponent(part))
    .filter((part) => part !== "." && part !== "..");

  const encoded = segments.map(encodePathSegment).join("/");
  return {
    href: `/${encoded}${hasTrailingSlash && encoded ? "/" : ""}`,
    key: encoded,
    isRoot: encoded === "",
    hasTrailingSlash,
  };
}

function encodePathSegment(segment: string): string {
  return encodeURIComponent(segment).replace(/%2F/gi, "/");
}

function directoryKey(path: PathInfo | string): string {
  const key = typeof path === "string" ? path : path.key;
  if (!key) return "";
  return key.endsWith("/") ? key : `${key}/`;
}

function fileKey(path: PathInfo | string): string {
  const key = typeof path === "string" ? path : path.key;
  return key.replace(/\/+$/g, "");
}

async function handlePropfind(request: Request, env: Env, path: PathInfo): Promise<Response> {
  const depth = request.headers.get("Depth") ?? "infinity";
  if (depth !== "0" && depth !== "1") {
    return new Response("Depth infinity is not supported", { status: 403 });
  }

  const entry = await statPath(env.BUCKET, path);
  if (!entry) return new Response("Not Found", { status: 404 });

  const entries = [entry];
  if (depth === "1" && entry.isCollection) {
    entries.push(...(await listChildren(env.BUCKET, path)));
  }

  const body = `<?xml version="1.0" encoding="utf-8"?>\n<D:multistatus xmlns:D="DAV:">\n${entries
    .map(renderPropResponse)
    .join("\n")}\n</D:multistatus>`;

  return new Response(body, {
    status: 207,
    headers: {
      ...DAV_HEADERS,
      "Content-Type": "application/xml; charset=utf-8",
    },
  });
}

async function statPath(bucket: R2Bucket, path: PathInfo): Promise<DavEntry | null> {
  if (path.isRoot) {
    return { href: "/", key: "", isCollection: true, size: 0 };
  }

  if (path.hasTrailingSlash) {
    const key = directoryKey(path);
    const exists = await directoryExists(bucket, key);
    return exists ? { href: `/${key}`, key, isCollection: true, size: 0 } : null;
  }

  const object = await bucket.head(fileKey(path));
  if (object) {
    return {
      href: `/${fileKey(path)}`,
      key: fileKey(path),
      isCollection: false,
      size: object.size,
      uploaded: object.uploaded,
    };
  }

  const key = directoryKey(path);
  const exists = await directoryExists(bucket, key);
  return exists ? { href: `/${key}`, key, isCollection: true, size: 0 } : null;
}

async function directoryExists(bucket: R2Bucket, key: string): Promise<boolean> {
  if (!key) return true;
  if (await bucket.head(key)) return true;
  const listed = await bucket.list({ prefix: key, limit: 1 });
  return listed.objects.length > 0;
}

async function listChildren(bucket: R2Bucket, path: PathInfo): Promise<DavEntry[]> {
  const prefix = path.isRoot ? "" : directoryKey(path);
  const entries: DavEntry[] = [];
  const seenDirectories = new Set<string>();
  let cursor: string | undefined;

  do {
    const listed = await bucket.list({ prefix, delimiter: "/", cursor });

    for (const delimitedPrefix of listed.delimitedPrefixes) {
      if (seenDirectories.has(delimitedPrefix)) continue;
      seenDirectories.add(delimitedPrefix);
      entries.push({
        href: `/${delimitedPrefix}`,
        key: delimitedPrefix,
        isCollection: true,
        size: 0,
      });
    }

    for (const object of listed.objects) {
      if (object.key === prefix) continue;
      entries.push({
        href: `/${object.key}`,
        key: object.key,
        isCollection: object.key.endsWith("/"),
        size: object.size,
        uploaded: object.uploaded,
      });
    }

    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);

  return entries.sort((a, b) => a.href.localeCompare(b.href));
}

function renderPropResponse(entry: DavEntry): string {
  const href = escapeXml(entry.href);
  const modified = entry.uploaded?.toUTCString() ?? new Date(0).toUTCString();
  const resourceType = entry.isCollection ? "<D:collection/>" : "";

  return `<D:response>
  <D:href>${href}</D:href>
  <D:propstat>
    <D:prop>
      <D:resourcetype>${resourceType}</D:resourcetype>
      <D:getcontentlength>${entry.size}</D:getcontentlength>
      <D:getlastmodified>${modified}</D:getlastmodified>
    </D:prop>
    <D:status>HTTP/1.1 200 OK</D:status>
  </D:propstat>
</D:response>`;
}

async function handleGet(env: Env, path: PathInfo, headOnly: boolean): Promise<Response> {
  if (path.isRoot || path.hasTrailingSlash) {
    return new Response("Not Found", { status: 404 });
  }

  const object = await env.BUCKET.get(fileKey(path));
  if (!object) return new Response("Not Found", { status: 404 });

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("Content-Length", String(object.size));
  headers.set("Last-Modified", object.uploaded.toUTCString());
  headers.set("ETag", object.httpEtag);

  return new Response(headOnly ? null : object.body, { headers });
}

async function handlePut(request: Request, env: Env, path: PathInfo): Promise<Response> {
  if (path.isRoot || path.hasTrailingSlash) {
    return new Response("PUT target must be a file path", { status: 409 });
  }

  const key = fileKey(path);
  const existed = await env.BUCKET.head(key);
  await ensureParentDirectories(env.BUCKET, key);
  await env.BUCKET.put(key, request.body, {
    httpMetadata: request.headers,
  });

  return new Response(null, { status: existed ? 204 : 201 });
}

async function handleDelete(env: Env, path: PathInfo): Promise<Response> {
  if (path.isRoot) return new Response("Cannot delete root", { status: 403 });

  const entry = await statPath(env.BUCKET, path);
  if (!entry) return new Response("Not Found", { status: 404 });

  if (!entry.isCollection) {
    await env.BUCKET.delete(entry.key);
    return new Response(null, { status: 204 });
  }

  let cursor: string | undefined;
  do {
    const listed = await env.BUCKET.list({ prefix: entry.key, cursor });
    await Promise.all(listed.objects.map((object) => env.BUCKET.delete(object.key)));
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);

  return new Response(null, { status: 204 });
}

async function handleMkcol(env: Env, path: PathInfo): Promise<Response> {
  if (path.isRoot) return new Response("Method Not Allowed", { status: 405 });

  const key = directoryKey(path);
  if (await directoryExists(env.BUCKET, key)) {
    return new Response("Method Not Allowed", { status: 405 });
  }

  await ensureParentDirectories(env.BUCKET, key);
  await env.BUCKET.put(key, "");
  return new Response(null, { status: 201 });
}

async function handleMoveCopy(request: Request, env: Env, path: PathInfo, move: boolean): Promise<Response> {
  const destination = request.headers.get("Destination");
  if (!destination) return new Response("Missing Destination", { status: 400 });

  const source = await statPath(env.BUCKET, path);
  if (!source) return new Response("Not Found", { status: 404 });

  const target = parsePath(destination, request.url);
  if (target.isRoot) return new Response("Conflict", { status: 409 });

  const targetKey = source.isCollection ? directoryKey(target) : fileKey(target);
  await ensureParentDirectories(env.BUCKET, targetKey);

  if (source.isCollection) {
    await copyDirectory(env.BUCKET, source.key, targetKey);
    if (move) await handleDelete(env, path);
  } else {
    await copyObject(env.BUCKET, source.key, targetKey);
    if (move) await env.BUCKET.delete(source.key);
  }

  return new Response(null, { status: 201 });
}

async function copyDirectory(bucket: R2Bucket, sourcePrefix: string, targetPrefix: string): Promise<void> {
  let cursor: string | undefined;
  do {
    const listed = await bucket.list({ prefix: sourcePrefix, cursor });
    await Promise.all(
      listed.objects.map((object) => {
        const suffix = object.key.slice(sourcePrefix.length);
        return copyObject(bucket, object.key, `${targetPrefix}${suffix}`);
      }),
    );
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);
}

async function copyObject(bucket: R2Bucket, sourceKey: string, targetKey: string): Promise<void> {
  const object = await bucket.get(sourceKey);
  if (!object) return;

  await bucket.put(targetKey, object.body, {
    httpMetadata: object.httpMetadata,
    customMetadata: object.customMetadata,
  });
}

async function ensureParentDirectories(bucket: R2Bucket, key: string): Promise<void> {
  const parts = key.split("/").filter(Boolean);
  const dirs = key.endsWith("/") ? parts : parts.slice(0, -1);
  let prefix = "";

  for (const dir of dirs) {
    prefix += `${dir}/`;
    if (!(await bucket.head(prefix))) {
      await bucket.put(prefix, "");
    }
  }
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
