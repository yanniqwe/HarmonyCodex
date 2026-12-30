'use strict';
// Uses only generated files. On the tablet pass an authorized parent to exercise public storage.
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os');
const assert = require('node:assert/strict'),
  { createHash } = require('node:crypto');
const { createStore } = require('./matepad-save/scripts/save.cjs');
const main = async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'CodexSave-'));
  let dest,
    count = 0;
  function pass(test) {
    console.log(`OK ${++count}  ${test}`);
  }
  try {
    const date = '2026-12-27',
      outs = path.join(tmp, date, '新对话', 'outputs');
    fs.mkdirSync(outs, { recursive: true });
    const onPad = !!process.argv[2];
    const userRoot = onPad ? '/storage/Users/currentUser' : path.join(tmp, 'mock');
    const parent = onPad ? path.resolve(process.argv[2]) : path.join(userRoot, 'Desktop');
    if (onPad) {
      assert.equal(process.platform, 'openharmony');
      assert.match(parent, /^\/storage\/Users\/currentUser\/(Desktop|Documents|Download)(\/|$)/);
    } else fs.mkdirSync(parent, { recursive: true });
    dest = fs.mkdtempSync(path.join(parent, 'CodexSave-'));
    const store = createStore(fs, path, createHash, tmp, userRoot);
    const input = (name, data) => {
      const file = path.join(outs, name);
      fs.writeFileSync(file, data, { flag: 'wx' });
      return file;
    };
    const save = (from) => store.save(from, dest);
    const source = input('工作记录 你好🧭.md', '鸿蒙\r\n中文\n');
    const old = path.join(dest, path.basename(source));
    fs.writeFileSync(old, '原件');
    const result = await save(source);
    assert.equal(path.basename(result.saved), '工作记录 你好🧭 (2).md');
    assert.equal(fs.readFileSync(old, 'utf8'), '原件');
    assert.equal(fs.readFileSync(result.saved, 'utf8'), '鸿蒙\r\n中文\n');
    pass('中文、空格、表情、换行和同名保留');
    const parts = await Promise.all(Array.from({ length: 8 }, () => save(source)));
    assert.equal(new Set(parts.map((o) => o.saved)).size, 8);
    assert(
      parts.every(
        (o) =>
          o.sha256 === result.sha256 && fs.readFileSync(o.saved).equals(fs.readFileSync(source)),
      ),
    );
    pass('八路并发互不覆盖');
    const mixed = input('Test.txt', 'new');
    fs.writeFileSync(path.join(dest, 'test.txt'), 'old');
    const insensitive = fs.existsSync(path.join(dest, 'Test.txt'));
    const test = await save(mixed);
    assert.equal(test.renamed, insensitive);
    assert.equal(fs.readFileSync(path.join(dest, 'test.txt'), 'utf8'), 'old');
    pass('大小写' + (insensitive ? '折叠时自动编号' : '敏感时保留原名'));
    const large = Buffer.alloc(3 * 1024 * 1024 + 11, 173);
    large[262144] = 42;
    large[large.length - 1] = 28;
    const copy = await save(input('多块数据.bin', large));
    assert(fs.readFileSync(copy.saved).equals(large));
    assert.equal(copy.sha256, createHash('sha256').update(large).digest('hex'));
    pass('跨缓冲区二进制文件与回读 SHA-256');
    assert.equal((await save(input('空文件', ''))).bytes, 0);
    pass('空文件');
    const long = input('中'.repeat(83) + '.txt', 'data');
    await save(long);
    const again = await save(long);
    assert(
      Buffer.byteLength(path.basename(again.saved)) <= 255 && again.saved.endsWith(' (2).txt'),
    );
    pass('长中文文件名加序号仍在 255 字节内');
    const deny = async (f, code) => assert.rejects(f, (e) => e.code === code);
    const before = fs.readdirSync(dest).sort();
    for (const bad of ['.env', 'credentials.json', 'a.p12', '身份.key', 'x\u202E.txt'])
      await deny(save(input(bad, 'fixture')), 'SOURCE');
    await deny(save(path.join(tmp, date, '新对话', 'work', 'x.md')), 'SOURCE');
    await deny(save(path.join(outs, '../else/x.md')), 'SOURCE');
    fs.mkdirSync(path.join(outs, '文件夹'));
    await deny(save(path.join(outs, '文件夹')), 'SOURCE');
    pass('拒绝隐藏文件、常见凭据名、双向控制字符、目录及越界源');
    for (const bad of ['桌面/../Documents', 'Desktop2', '桌面/.不可见', tmp])
      await deny(store.save(source, bad), 'TARGET');
    await deny(store.save(source, path.join(dest, '不存在')), 'ENOENT');
    assert.deepEqual(fs.readdirSync(dest).sort(), before);
    pass('拒绝越界及不存在的目标，原目录不变');
    const snap = await store.describe(source);
    fs.appendFileSync(source, '更新');
    await deny(store.save(source, dest, snap.info), 'CHANGED');
    pass('选中文件后又发生更新');
    const instrument = (mutate) => {
      const io = Object.create(fs.promises);
      io.open = async (...args) => {
        const fh = await fs.promises.open(...args);
        if (args[1] & fs.constants.O_CREAT) mutate(fh, args[0]);
        return fh;
      };
      return createStore(
        { promises: io, constants: fs.constants },
        path,
        createHash,
        tmp,
        userRoot,
      );
    };
    const changed = instrument(() => fs.appendFileSync(source, '正在写入'));
    await deny(changed.save(source, dest), 'CHANGED');
    assert.deepEqual(fs.readdirSync(dest).sort(), before);
    pass('复制过程中源变化，清理本次副本');
    const full = instrument((fh) => {
      fh.write = async () => {
        throw Object.assign(new Error(), { code: 'ENOSPC' });
      };
    });
    await deny(full.save(source, dest), 'ENOSPC');
    assert.deepEqual(fs.readdirSync(dest).sort(), before);
    pass('模拟空间不足，未留下空副本');
    const corrupt = instrument((fh) => {
      const sync = fh.sync.bind(fh);
      fh.sync = async () => {
        await fh.write(Buffer.from('!'), 0, 1, 0);
        await sync();
      };
    });
    await deny(corrupt.save(source, dest), 'VERIFY');
    assert.deepEqual(fs.readdirSync(dest).sort(), before);
    pass('模拟损坏，捕获校验失败');
    const replace = instrument((fh, file) => {
      fh.sync = async () => {
        fs.renameSync(file, file + '.bak');
        fs.writeFileSync(file, '其他副本', { flag: 'wx' });
      };
    });
    const x = input('替换.dat', 'first');
    await deny(replace.save(x, dest), 'VERIFY');
    assert.equal(fs.readFileSync(path.join(dest, '替换.dat'), 'utf8'), '其他副本');
    pass('目标被替换时不删除新文件');
    console.log(`通过 ${count} 项`);
  } finally {
    if (dest) fs.rmSync(dest, { recursive: true, force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
};
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
