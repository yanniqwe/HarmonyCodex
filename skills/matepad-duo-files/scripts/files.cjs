'use strict';
// Local filesystem only. No remote client is imported into this module.
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os'),
  crypto = require('node:crypto');
const BASE = '/storage/Users/currentUser',
  HOME = path.join(os.homedir(), '.matepad-duo-files/v1');
const defaults = {
  桌面: 'Desktop',
  文档: 'Documents',
  下载: 'Download',
  音乐: 'Music',
  视频: 'Videos',
  图片: 'Pictures',
};
const fail = (test, code) => {
  if (!test) throw Error(code);
};
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const id = () => crypto.randomBytes(12).toString('hex');
const stamp = (s) => [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs].join(':');
const sensitive = (n) =>
  /^\.|(?:^|[. _-])(?:auth|tokens?|secrets?|cookies?|login data|credentials?|shadow|id_rsa|id_ed25519|passwords?|账户凭证|配对材料|密钥|私钥)(?:$|[. _-])|\.(?:pem|key|p12|pfx|jks|keystore|p7b|cer)$/i.test(
    n,
  );
const allowed = (n) =>
  n &&
  n !== '.' &&
  n !== '..' &&
  !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069\\/:]/u.test(n) &&
  !sensitive(n) &&
  Buffer.byteLength(n) <= 255;
function reading(file, cb) {
  const fd = fs.openSync(
    file,
    fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK,
  );
  try {
    const a = fs.fstatSync(fd);
    fail(a.isFile() && a.nlink === 1, 'NOT_FILE');
    const result = cb(fd, a);
    fail(
      stamp(fs.fstatSync(fd)) === stamp(a) && stamp(fs.lstatSync(file)) === stamp(a),
      'SOURCE_CHANGED',
    );
    return result;
  } finally {
    fs.closeSync(fd);
  }
}
function identity(file) {
  return reading(file, (fd, s) => {
    const hash = crypto.createHash('sha256'),
      buf = Buffer.allocUnsafe(1024 * 1024);
    let n = 0;
    for (;;) {
      const len = fs.readSync(fd, buf);
      if (!len) break;
      hash.update(buf.subarray(0, len));
      n += len;
    }
    fail(n === s.size, 'SHORT_READ');
    return { bytes: n, hash: hash.digest('hex'), stamp: stamp(s) };
  });
}
function same(file, expected) {
  const v = identity(file);
  fail(
    v.hash === expected.hash &&
      v.bytes === expected.bytes &&
      (!expected.stamp || expected.stamp === v.stamp),
    'CHANGED',
  );
  return v;
}
function exclusive(file, source, expected) {
  const fd = fs.openSync(file, 'wx', 0o600);
  const original = fs.fstatSync(fd);
  try {
    if (Buffer.isBuffer(source)) fs.writeFileSync(fd, source);
    else
      reading(source, (input) => {
        const buf = Buffer.allocUnsafe(1024 * 1024);
        for (;;) {
          const n = fs.readSync(input, buf);
          if (!n) break;
          let off = 0;
          while (off < n) {
            const k = fs.writeSync(fd, buf, off, n - off);
            fail(k > 0, 'SHORT_WRITE');
            off += k;
          }
        }
      });
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  const after = fs.lstatSync(file);
  fail(original.dev === after.dev && original.ino === after.ino, 'REPLACED');
  return same(file, { bytes: expected.bytes, hash: expected.hash });
}
function error(e) {
  return e.code || (/^[A-Z_]+$/.test(e.message) ? e.message : 'LOCAL_ERROR');
}
function manager(base = BASE, home = HOME) {
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  fail(fs.realpathSync(home) === home, 'PRIVATE_ROOT');
  const roots = { ...defaults };
  const attached = path.join(home, 'attached.json');
  function validMount(alias, relative) {
    return (
      typeof alias === 'string' &&
      /^[\p{L}\p{N}_-]{1,32}$/u.test(alias) &&
      !['__proto__', 'constructor', 'prototype'].includes(alias) &&
      !Object.hasOwn(defaults, alias) &&
      typeof relative === 'string' &&
      relative.length <= 512 &&
      relative.split('/').every((n) => allowed(n) && !n.startsWith('.'))
    );
  }
  if (fs.existsSync(attached)) {
    const v = JSON.parse(fs.readFileSync(attached, 'utf8'));
    for (const [alias, relative] of Object.entries(v)) {
      fail(validMount(alias, relative), 'MOUNT');
      roots[alias] = relative;
    }
  }
  function mounts() {
    return Object.fromEntries(Object.entries(roots).filter(([k]) => !Object.hasOwn(defaults, k)));
  }
  function mount(alias, absolute) {
    if (absolute) {
      fail(typeof absolute === 'string' && absolute.startsWith(base + '/'), 'PATH');
      const relative = absolute.slice(base.length + 1);
      fail(validMount(alias, relative) && !Object.hasOwn(roots, alias), 'MOUNT');
      fail(
        fs.realpathSync(absolute) === absolute && fs.lstatSync(absolute).isDirectory(),
        'DIRECTORY',
      );
      fs.opendirSync(absolute).closeSync();
      roots[alias] = relative;
    } else {
      fail(Object.hasOwn(mounts(), alias), 'ALIAS');
      delete roots[alias];
    }
    const tmp = path.join(home, id() + '.tmp');
    write(tmp, mounts());
    fs.renameSync(tmp, attached);
    return { alias, state: absolute ? 'MOUNTED' : 'DETACHED' };
  }
  function find(v, absent = false) {
    fail(typeof v === 'string' && v.length <= 2048, 'PATH');
    const [r, ...parts] = v.split('/');
    fail(Object.hasOwn(roots, r) && parts.every(allowed), 'PATH');
    let file = path.join(base, roots[r]);
    const root = fs.lstatSync(file);
    fail(root.isDirectory() && fs.realpathSync(file) === file, 'ROOT');
    if (absent) fail(parts.length, 'ROOT');
    for (let i = 0; i < parts.length; i++) {
      file = path.join(file, parts[i]);
      const last = i === parts.length - 1;
      let st;
      try {
        st = fs.lstatSync(file);
      } catch (e) {
        if (last && absent && e.code === 'ENOENT') return file;
        throw e;
      }
      fail(!st.isSymbolicLink() && fs.realpathSync(file) === file, 'LINK');
      if (last && absent) throw Error('EXISTS');
      fail(st.isDirectory() || (last && st.isFile()), 'UNSUPPORTED');
    }
    return file;
  }
  function access() {
    return Object.keys(roots).map((name) => {
      let readable = false,
        writable = false,
        status = 'UNKNOWN';
      try {
        const f = find(name);
        const d = fs.opendirSync(f);
        d.closeSync();
        readable = true;
        status = 'READ';
        fs.accessSync(f, fs.constants.W_OK);
        writable = true;
        status = 'READ_WRITE';
      } catch (e) {
        if (!readable) status = error(e);
      }
      return { name, readable, writable, status };
    });
  }
  function list(v, query = '', offset = 0) {
    fail(
      typeof query === 'string' &&
        query.length <= 120 &&
        Number.isSafeInteger(offset) &&
        offset >= 0,
      'QUERY',
    );
    const q = query.trim().toLowerCase(),
      queue = [v],
      files = [];
    let skipped = 0,
      visited = 0,
      partial = false;
    while (queue.length) {
      const dir = queue.shift();
      let entries;
      try {
        entries = fs.readdirSync(find(dir), { withFileTypes: true });
      } catch (e) {
        if (dir === v) throw e;
        skipped++;
        continue;
      }
      for (const entry of entries) {
        if (++visited > 30000) {
          partial = true;
          break;
        }
        const name = entry.name;
        if (!allowed(name) || entry.isSymbolicLink()) {
          skipped++;
          continue;
        }
        const rel = dir + '/' + name;
        try {
          const f = find(rel),
            s = fs.lstatSync(f);
          if (q && s.isDirectory()) queue.push(rel);
          if (!q || name.toLowerCase().includes(q))
            files.push({
              name,
              path: rel,
              dir: s.isDirectory(),
              size: s.isFile() ? s.size : null,
              mtime: Math.trunc(s.mtimeMs),
            });
        } catch {
          skipped++;
        }
      }
      if (partial) break;
    }
    files.sort(
      (a, b) =>
        +b.dir - +a.dir ||
        a.name.localeCompare(b.name, 'zh-CN', { numeric: true }) ||
        a.path.localeCompare(b.path),
    );
    return {
      folder: v,
      visited,
      skipped,
      partial,
      total: files.length,
      items: files.slice(offset, offset + 100),
    };
  }
  function preview(v) {
    return reading(find(v), (fd, s) => {
      const b = Buffer.alloc(Math.min(128 * 1024, s.size));
      const n = fs.readSync(fd, b);
      const bytes = b.subarray(0, n);
      fail(!bytes.includes(0), 'BINARY');
      let text;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: n < s.size });
      } catch {
        throw Error('BINARY');
      }
      fail(
        !/-----BEGIN .*PRIVATE KEY-----|(?:bearer\s+[\w.-]{15}|sk-[a-z0-9_-]{16,}|(?:密码|口令|password|secret|api[_-]?key|access[_-]?token)\s*[:=：])/i.test(
          text,
        ),
        'PROTECTED',
      );
      return {
        path: v,
        size: s.size,
        text,
        truncated: s.size > n,
        hash: n === s.size ? sha(bytes) : null,
      };
    });
  }
  const write = (f, obj) =>
    fs.writeFileSync(f, JSON.stringify(obj), { flag: 'wx', mode: 0o600, flush: true });
  function logPath(ref, suffix) {
    fail(typeof ref === 'string' && /^[a-f0-9]{24}$/.test(ref), 'ID');
    return path.join(home, ref + '.' + suffix);
  }
  function event(ref, k) {
    try {
      return JSON.parse(fs.readFileSync(logPath(ref, k), 'utf8'));
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
  }
  function history() {
    return fs
      .readdirSync(home)
      .filter((n) => /^[0-9a-f]{24}\.start$/.test(n))
      .map((n) => {
        const ref = n.slice(0, 24),
          v = event(ref, 'start');
        return {
          ...v,
          state: event(ref, 'undo')
            ? 'UNDONE'
            : event(ref, 'undoing')
              ? 'CHECK_UNDO'
              : event(ref, 'done')
                ? 'DONE'
                : event(ref, 'error')?.error || 'INTERRUPTED',
        };
      })
      .sort((a, b) => b.time - a.time)
      .slice(0, 100);
  }
  function describe(op, src, dst, text, expected) {
    fail(['mkdir', 'create', 'edit', 'copy', 'move', 'trash'].includes(op), 'OP');
    if (['mkdir', 'create', 'trash', 'edit'].includes(op)) dst = null;
    const fresh = ['mkdir', 'create'].includes(op);
    const file = find(src, fresh);
    let before = null;
    if (!fresh) {
      before = identity(file);
      if (expected) fail(expected === before.hash, 'CHANGED');
      if (op === 'edit') {
        const a = preview(src);
        fail(!a.truncated && expected === before.hash && a.hash === expected, 'CHECK_VERSION');
      }
    }
    if (op === 'copy' || op === 'move') {
      fail(src !== dst, 'SAME');
      find(dst, true);
    }
    let content = null;
    if (op === 'create' || op === 'edit') {
      fail(
        typeof text === 'string' && !text.includes('\0') && Buffer.byteLength(text) <= 131072,
        'TEXT',
      );
      content = { hash: sha(Buffer.from(text)), bytes: Buffer.byteLength(text) };
    }
    return { op, src, dst, before, content };
  }
  function apply(op, src, dst, text, expected, plan) {
    const d = describe(op, src, dst, text, expected);
    if (plan) fail(sha(JSON.stringify(d)) === plan, 'PLAN_CHANGED');
    const ref = id(),
      save = (k, v) => write(logPath(ref, k), v);
    save('start', { id: ref, time: Date.now(), ...d });
    let after = null;
    try {
      if (op === 'mkdir') {
        const f = find(src, true);
        fs.mkdirSync(f);
        const s = fs.lstatSync(f);
        after = { ino: s.ino, dev: s.dev };
      }
      if (op === 'create') after = exclusive(find(src, true), Buffer.from(text), d.content);
      if (op === 'copy' || op === 'move') {
        after = exclusive(find(dst, true), find(src), d.before);
        if (op === 'move') {
          same(find(dst), after);
          same(find(src), d.before);
          fs.unlinkSync(find(src));
        }
      }
      if (op === 'trash' || op === 'edit') {
        const backup = logPath(ref, 'original');
        exclusive(backup, find(src), d.before);
        same(find(src), d.before);
        fs.unlinkSync(find(src));
        if (op === 'edit') after = exclusive(find(src, true), Buffer.from(text), d.content);
      }
      save('done', { after });
      return {
        id: ref,
        op,
        src,
        dst: d.dst,
        bytes: after?.bytes ?? d.before?.bytes ?? 0,
        state: 'DONE',
      };
    } catch (e) {
      save('error', { error: error(e) });
      throw Object.assign(Error(error(e)), { ref });
    }
  }
  function undo(ref) {
    const d = event(ref, 'start'),
      done = event(ref, 'done');
    fail(d && done && !event(ref, 'undo') && !event(ref, 'undoing'), 'CHECK_RECORD');
    const { op, src, dst, before } = d,
      after = done.after;
    const source = find(dst || src, op === 'trash');
    let back;
    if (op === 'mkdir') {
      const st = fs.lstatSync(source);
      fail(
        st.ino === after.ino &&
          st.dev === after.dev &&
          st.isDirectory() &&
          !fs.readdirSync(source).length,
        'NOT_EMPTY_OR_CHANGED',
      );
    } else if (op !== 'trash') same(source, after);
    if (op === 'move') find(src, true);
    if (op === 'trash' || op === 'edit') {
      back = logPath(ref, 'original');
      same(back, { hash: before.hash, bytes: before.bytes });
    }
    write(logPath(ref, 'undoing'), { time: Date.now() });
    if (op === 'mkdir') fs.rmdirSync(source);
    else {
      if (op === 'move') exclusive(find(src, true), source, after);
      if (op !== 'trash') {
        same(source, after);
        fs.unlinkSync(source);
      }
      if (back) exclusive(find(src, true), back, before);
    }
    write(logPath(ref, 'undo'), { time: Date.now() });
    return { id: ref, state: 'UNDONE', op, src };
  }
  function recover(ref, dst) {
    const d = event(ref, 'start');
    fail(d && ['trash', 'edit'].includes(d.op), 'CHECK_RECORD');
    const file = logPath(ref, 'original');
    same(file, { hash: d.before.hash, bytes: d.before.bytes });
    return restoreFile(file, dst, d.before);
  }
  function restoreFile(file, dst, before, op = 'restore') {
    const ref = id();
    find(dst, true);
    write(logPath(ref, 'start'), { id: ref, time: Date.now(), op, src: dst });
    const after = exclusive(find(dst, true), file, before);
    write(logPath(ref, 'done'), { after });
    return { id: ref, src: dst, state: 'DONE' };
  }
  function run([op, src, dst, text]) {
    if (op === 'mount') {
      fail(dst, 'PATH');
      return mount(src, dst);
    }
    if (op === 'detach') return mount(src);
    if (op === 'roots') return access();
    if (op === 'list' || op === 'search')
      return list(src, op === 'search' ? dst : '', Number((op === 'list' ? dst : text) || 0));
    if (op === 'preview') return preview(src);
    if (op === 'info') return identity(find(src));
    if (op === 'history') return history();
    if (op === 'undo') return undo(src);
    if (op === 'recover') return recover(src, dst);
    if (op === 'edit') return apply(op, src, null, text, dst);
    if (op === 'create') return apply(op, src, null, dst);
    return apply(op, src, dst);
  }
  return { access, find, list, preview, history, apply, describe, undo, recover, run, mounts };
}
if (require.main === module) {
  try {
    fail(process.platform === 'openharmony', 'OPENHARMONY_ONLY');
    const args = process.argv.slice(2);
    fail(
      [
        'roots',
        'list',
        'search',
        'info',
        'preview',
        'history',
        'mkdir',
        'create',
        'edit',
        'copy',
        'move',
        'trash',
        'recover',
        'undo',
        'mount',
        'detach',
      ].includes(args[0]),
      'OP',
    );
    console.log(JSON.stringify(manager().run(args), null, 2));
  } catch (e) {
    console.error(error(e), e.ref || '');
    process.exitCode = 1;
  }
}
module.exports = { manager, sha, error, identity };
