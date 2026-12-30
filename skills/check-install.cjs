'use strict';
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os'),
  assert = require('node:assert/strict');
const { apply, skills } = require('./skills.cjs');
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hc-check-')));
try {
  for (const name of skills) {
    assert.match(apply(home, 'install', name), /已安装并核对/);
    assert.match(apply(home, 'check', name), /内容一致/);
    assert.match(apply(home, 'install', name), /内容一致/);
    const file = path.join(home, 'skills', name, 'SKILL.md'),
      data = fs.readFileSync(file);
    fs.appendFileSync(file, 'local edit');
    for (const op of ['install', 'check', 'remove'])
      assert.throws(() => apply(home, op, name), /保留原目录/);
    assert(fs.readFileSync(file, 'utf8').endsWith('local edit'));
    fs.writeFileSync(file, data);
    assert.match(apply(home, 'remove', name), /已移出/);
    assert(!fs.existsSync(file));
    assert(
      fs
        .readdirSync(home)
        .some(
          (n) =>
            n.startsWith('skills-backup-') && fs.existsSync(path.join(home, n, name, 'SKILL.md')),
        ),
    );
    console.log(name, 'OK');
  }
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}
