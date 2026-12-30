'use strict';
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os'),
  crypto = require('node:crypto');
const skills = ['matepad-save', 'matepad-duo-files'];
const check = (ok, msg) => {
  if (!ok) throw new Error(msg);
};
function safeDir(p) {
  check(
    fs.lstatSync(p).isDirectory() && fs.realpathSync(p) === p,
    '请使用实际目录，不要使用链接。',
  );
}
function inventory(root) {
  safeDir(root);
  const items = [];
  function walk(dir) {
    for (const file of fs.readdirSync(dir).sort()) {
      const p = path.join(dir, file),
        entry = fs.lstatSync(p);
      if (entry.isDirectory()) {
        safeDir(p);
        walk(p);
        continue;
      }
      check(
        entry.isFile() && entry.nlink === 1 && entry.size <= 1024 * 1024,
        '目录中存在链接或非预期文件。',
      );
      items.push([
        path.relative(root, p),
        crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'),
      ]);
    }
  }
  walk(root);
  return JSON.stringify(items);
}
function apply(home, op, name) {
  check(
    skills.includes(name) && ['install', 'check', 'remove'].includes(op),
    '用法：node skills.cjs install|check|remove [技能名]',
  );
  check(path.isAbsolute(home), 'CODEX_HOME 应为绝对路径。');
  safeDir(home);
  const parent = path.join(home, 'skills'),
    src = path.join(__dirname, name),
    dst = path.join(parent, name);
  const match = inventory(src);
  if (op === 'install' && !fs.existsSync(parent)) fs.mkdirSync(parent, { mode: 0o700 });
  safeDir(parent);
  if (fs.lstatSync(dst, { throwIfNoEntry: false })) {
    check(inventory(dst) === match, name + ' 与当前包不同，已保留原目录。');
    if (op !== 'remove') return '已安装，内容一致';
    const archive = fs.mkdtempSync(path.join(home, 'skills-backup-'));
    fs.renameSync(dst, path.join(archive, name));
    return '已移出技能目录，保留在 ' + path.basename(archive);
  }
  if (op === 'remove') return '未安装';
  check(op === 'install', name + ' 未安装。');
  fs.mkdirSync(dst, { mode: 0o700 });
  for (const [key] of JSON.parse(match)) {
    const target = path.join(dst, key),
      dir = path.dirname(target);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    safeDir(dir);
    fs.copyFileSync(path.join(src, key), target, fs.constants.COPYFILE_EXCL);
  }
  check(match === inventory(dst), '安装校验失败，请检查技能目录。');
  return '已安装并核对内容';
}
if (require.main === module) {
  const [op, ...names] = process.argv.slice(2);
  try {
    check(process.platform === 'openharmony', '请在鸿蒙 Codex 的终端执行。');
    const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
    for (const name of names.length ? names : skills) console.log(name, apply(home, op, name));
  } catch (e) {
    console.error(e.code || e.message);
    process.exitCode = 1;
  }
}
module.exports = { apply, skills };
