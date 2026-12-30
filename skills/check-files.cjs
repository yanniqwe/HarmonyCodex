'use strict';
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os');
const assert = require('node:assert/strict');
const { manager } = require('./matepad-duo-files/scripts/files.cjs');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'duo-files-test-')));
let tests = 0;
function test(label, fn) {
  fn();
  console.log('OK', ++tests, label);
}
try {
  const pub = path.join(root, 'public'),
    home = path.join(root, 'private');
  const docs = path.join(pub, 'Documents'),
    a = path.join(docs, '一.txt');
  fs.mkdirSync(docs, { recursive: true });
  const call = (...args) => manager(pub, home).run(args);
  const preview = () => call('preview', '文档/一.txt');
  const run = (op, ...args) => call(op, '文档/一.txt', ...args);
  test('区分已授权和缺失目录', () =>
    assert.equal(call('roots').filter((e) => e.readable).length, 1));
  const first = run('create', '初稿');
  test('中文与版本', () => assert.equal(preview().text, '初稿'));
  test('不覆盖', () => assert.throws(() => run('create', '其他'), /EXISTS/));
  test('目录范围', () => assert.throws(() => call('info', '文档/../x'), /PATH/));
  test('拒绝敏感文件', () => assert.throws(() => call('info', '文档/credentials.json'), /PATH/));
  for (const name of ['.env.local', 'auth.json', 'app-secret.json'])
    test('拒绝 ' + name, () => assert.throws(() => call('info', '文档/' + name), /PATH/));
  test('拒绝过期摘要', () => assert.throws(() => run('edit', 'wrong', '改稿'), /CHANGED/));
  const change = run('edit', preview().hash, '改稿');
  test('按摘要修改', () => assert.equal(preview().text, '改稿'));
  test('从编辑前的备份另存', () => {
    call('recover', change.id, '文档/副本.txt');
    assert.equal(call('preview', '文档/副本.txt').text, '初稿');
  });
  test('撤销编辑', () => {
    call('undo', change.id);
    assert.equal(preview().text, '初稿');
  });
  test('拒绝重复撤销', () => assert.throws(() => call('undo', change.id), /CHECK_RECORD/));
  test('复制保留源', () => {
    run('copy', '文档/复制.txt');
    assert.equal(run('info').hash, call('info', '文档/复制.txt').hash);
  });
  test('移动后撤销', () => {
    const r = run('move', '文档/临时.txt');
    assert(!fs.existsSync(a));
    call('undo', r.id);
    assert.equal(preview().text, '初稿');
  });
  test('回收后恢复', () => {
    const r = run('trash');
    assert(!fs.existsSync(a));
    call('undo', r.id);
    assert.equal(preview().text, '初稿');
  });
  test('拒绝硬链接', () => {
    const alias = path.join(docs, 'other.txt');
    fs.linkSync(a, alias);
    assert.throws(preview, /NOT_FILE/);
    fs.unlinkSync(alias);
  });
  test('拒绝二进制预览', () => {
    fs.writeFileSync(path.join(docs, 'x.bin'), Buffer.from([0, 255]));
    assert.throws(() => call('preview', '文档/x.bin'), /BINARY/);
  });
  test('分页搜索', () => {
    assert.equal(call('search', '文档', 'txt', '1').items.length, 2);
  });
  test('外部改动保留', () => {
    fs.writeFileSync(a, '独立编辑');
    assert.throws(() => call('undo', first.id), /CHANGED/);
    assert.equal(preview().text, '独立编辑');
  });
  test('历史可读', () =>
    assert(call('history').some((x) => x.id === change.id && x.state === 'UNDONE')));
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
