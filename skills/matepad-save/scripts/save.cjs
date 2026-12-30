'use strict';
// The build step embeds this factory in the Electron main process. Keep it self-contained.
function createStore(fs, path, createHash, codex, userRoot) {
  const io = fs.promises,
    C = fs.constants;
  const destinations = { 桌面: 'Desktop', 文档: 'Documents', 下载: 'Download' };
  const roots = Object.values(destinations).map((name) => path.join(userRoot, name));
  const fail = (code) => {
    throw Object.assign(new Error(code), { code });
  };
  const safe = (s) =>
    s && !/^[. ]|[. ]$|[\\/:*?"<>|\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(s);
  const eligible = (s) =>
    safe(s) &&
    !/(?:^|[._ -])(?:credentials?|auth|tokens?|passwords?|secrets?|cookies?|id_(?:rsa|ed25519|ecdsa))(?:[._ -]|$)|\.(?:pem|key|p12|pfx|p7b|cer|jks|keystore|env|kdbx|har)$/i.test(
      s,
    );
  const same = (a, b) => a.dev === b.dev && a.ino === b.ino;
  const stable = (a, b) =>
    same(a, b) && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
  const stat = (name) => io.lstat(name, { bigint: true });
  async function directory(root, segments) {
    let dir = root;
    for (const part of ['', ...segments]) {
      if (part) dir = path.join(dir, part);
      if (!(await stat(dir)).isDirectory()) fail('FOLDER');
    }
    if ((await io.realpath(dir)) !== dir) fail('FOLDER');
    return dir;
  }
  async function destination(value) {
    if (!value || value.split('/').includes('..')) fail('TARGET');
    const [first, ...rest] = value.split('/');
    const base = Object.hasOwn(destinations, first) ? destinations[first] : first;
    const dir = path.isAbsolute(value) ? path.normalize(value) : path.join(userRoot, base, ...rest);
    const root = roots.find((p) => dir === p || dir.startsWith(p + path.sep));
    if (!root) fail('TARGET');
    const parts = path.relative(root, dir).split(path.sep).filter(Boolean);
    if (!parts.every(safe)) fail('TARGET');
    return directory(root, parts);
  }
  async function describe(name) {
    const parts = path.relative(codex, name).split(path.sep);
    const file = parts.pop();
    if (
      parts.length < 3 ||
      !/^\d{4}-\d\d-\d\d$/.test(parts[0]) ||
      parts[2] !== 'outputs' ||
      !parts.every(safe) ||
      !parts.slice(3).every(eligible) ||
      !eligible(file)
    )
      fail('SOURCE');
    const parent = await directory(codex, parts);
    const full = path.join(parent, file),
      info = await stat(full);
    if (!info.isFile() || info.nlink !== 1n) fail('SOURCE');
    return { full, file, info, label: parts[0] + '/' + parts[1] };
  }
  function numbered(file, n) {
    if (n === 1) return file;
    const ext = path.extname(file),
      suffix = ` (${n})${ext}`;
    const stem = Array.from(file.slice(0, file.length - ext.length));
    while (stem.length && Buffer.byteLength(stem.join('') + suffix) > 255) stem.pop();
    if (!stem.length) fail('ENAMETOOLONG');
    return stem.join('') + suffix;
  }
  async function reserve(dir, file) {
    for (let n = 1; n <= 999; n++) {
      const name = path.join(dir, numbered(file, n));
      try {
        const fd = await io.open(name, C.O_RDWR | C.O_CREAT | C.O_EXCL | C.O_NOFOLLOW, 0o600);
        return { name, fd };
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
      }
    }
    fail('FULL');
  }
  async function digest(handle, length, writeTo) {
    const hash = createHash('sha256'),
      chunk = Buffer.allocUnsafe(256 * 1024);
    for (let offset = 0; offset < length; ) {
      const { bytesRead: count } = await handle.read(
        chunk,
        0,
        Math.min(chunk.length, length - offset),
        offset,
      );
      if (!count) fail('CHANGED');
      hash.update(chunk.subarray(0, count));
      if (writeTo) {
        for (let pos = 0; pos < count; ) {
          const { bytesWritten: size } = await writeTo.write(chunk, pos, count - pos, offset + pos);
          if (!size) fail('EIO');
          pos += size;
        }
      }
      offset += count;
    }
    return hash.digest('hex');
  }
  async function save(source, target, expected) {
    const record = await describe(source),
      dir = await destination(target);
    const { full, file, info } = record;
    if (expected && !stable(info, expected)) fail('CHANGED');
    const bytes = Number(info.size);
    if (!Number.isSafeInteger(bytes)) fail('EFBIG');
    const input = await io.open(full, C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK);
    let output,
      created,
      done = false;
    try {
      if (!stable(info, await input.stat({ bigint: true }))) fail('CHANGED');
      output = await reserve(dir, file);
      created = await output.fd.stat({ bigint: true });
      const sha256 = await digest(input, bytes, output.fd);
      await output.fd.sync();
      await output.fd.close();
      const written = await stat(output.name);
      if (!same(created, written) || written.size !== info.size) fail('VERIFY');
      const check = await io.open(output.name, C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK);
      try {
        if (
          !stable(written, await check.stat({ bigint: true })) ||
          sha256 !== (await digest(check, bytes)) ||
          !stable(written, await stat(output.name))
        )
          fail('VERIFY');
      } finally {
        await check.close();
      }
      if (!stable(info, await input.stat({ bigint: true })) || !stable(info, await stat(full)))
        fail('CHANGED');
      done = true;
      return { saved: output.name, bytes, sha256, renamed: path.basename(output.name) !== file };
    } finally {
      await input.close().catch(() => {});
      if (output && !done) {
        await output.fd.close().catch(() => {});
        // Never remove another writer's replacement at the destination.
        try {
          if (created && same(created, await stat(output.name))) await io.unlink(output.name);
        } catch (e) {
          if (e.code !== 'ENOENT') fail('PARTIAL');
        }
      }
    }
  }
  function explain(code) {
    const messages = {
      SOURCE: '请选择对话 outputs 里的普通成品文件，避开隐藏文件、链接和凭据。',
      TARGET: '请选择本机桌面、文档、下载或其中已有的文件夹。',
      FOLDER: '请选择本机实际文件夹，路径中不能含链接。',
      CHANGED: '原文件有变化。请等生成完成后重新选取。',
      VERIFY: '副本校验失败，请检查存储空间后重试。',
      EACCES: '没有读写授权。请用鸿蒙目录选择器重新选择具体的文件夹。',
      ENOENT: '找不到文件或文件夹，请确认名称和位置。',
      ENOSPC: '存储空间不足。',
      FULL: '同名文件过多，请换一个文件夹。',
      PARTIAL: '写入中断，目标文件夹可能留有不完整的副本。',
      ENAMETOOLONG: '文件名过长，请缩短后重试。',
    };
    return messages[code === 'EPERM' ? 'EACCES' : code] || '保存失败，请检查文件和目标文件夹。';
  }
  return { describe, save, explain, directory, safe, eligible };
}
module.exports = { createStore };
if (require.main === module) {
  const path = require('node:path');
  const store = createStore(
    require('node:fs'),
    path,
    require('node:crypto').createHash,
    path.join(require('node:os').homedir(), 'Documents', 'Codex'),
    '/storage/Users/currentUser',
  );
  const [from, to] = process.argv.slice(2);
  if (process.platform !== 'openharmony' || process.argv.length !== 4 || !from || !to) {
    console.error(
      '在 MatePad 上使用 node save.cjs "outputs/文件名" "下载"。也可指定桌面、文档或已有子目录。',
    );
    process.exitCode = 2;
  } else {
    store.save(path.resolve(from), to).then(
      (result) => console.log(JSON.stringify(result)),
      (e) => {
        console.error(store.explain(e.code), e.code || 'ERROR');
        process.exitCode = 1;
      },
    );
  }
}
