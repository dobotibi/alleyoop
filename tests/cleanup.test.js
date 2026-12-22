'use strict';
// Temporary exports: deleted right after a successful job, after 24 h otherwise. Run: node tests/cleanup.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dunk-cleanup-'));
process.env.TMPDIR = process.env.TEMP = process.env.TMP = base; // before the modules read os.tmpdir()
const { cleanupOld, JOB_ROOT, STAGING_ROOT } = require('../dunk/src/batches');
const { createQueue } = require('../dunk/src/queue');
assert(JOB_ROOT.startsWith(fs.realpathSync(base)) || JOB_ROOT.startsWith(base), 'test must not touch the real temp dir');

const age = (d, hours) => { const t = new Date(Date.now() - hours * 3600e3); fs.utimesSync(d, t, t); };
const make = (root, name, hours) => {
  const d = path.join(root, name);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, '01_layer.pdf'), 'x');
  age(d, hours);
  return d;
};
const payload = () => ({
  manifest: { lang: 'en', frame: { name: 'Frame' }, elements: [{ file: '01_a.pdf' }] },
  files: { '01_a.pdf': Buffer.from('x').toString('base64') },
});
const queue = (runJsx) => createQueue({
  getSettings: () => ({ outputDir: path.join(base, 'out') }),
  resolveIllustrator: () => '/fake', jsxPath: 'x', runJsx,
});

(async () => {
  for (const root of [JOB_ROOT, STAGING_ROOT]) {
    const old = make(root, 'old', 25);
    const fresh = make(root, 'fresh', 23);
    assert.strictEqual(cleanupOld(), 1);
    assert(!fs.existsSync(old), 'older than 24 h is deleted: ' + root);
    assert(fs.existsSync(fresh), 'younger than 24 h is kept: ' + root);
    fs.rmSync(root, { recursive: true });
  }
  assert.strictEqual(cleanupOld(), 0); // no folders yet: no crash

  await queue(async (app, jsx, a) => { fs.writeFileSync(a[1], 'AI'); return 'OK'; }).enqueue(payload());
  assert.deepStrictEqual(fs.readdirSync(JOB_ROOT), [], 'a successful job leaves nothing behind');

  const failing = queue(async () => 'ERR: boom');
  for (let i = 0; i < 7; i++) await assert.rejects(failing.enqueue(payload()));
  const kept = fs.readdirSync(JOB_ROOT);
  assert.strictEqual(kept.length, 5, 'only the last 5 failed jobs are kept');
  kept.forEach((n) => age(path.join(JOB_ROOT, n), 25));
  assert.strictEqual(cleanupOld(), 5); // no queue state needed, so it also works after a restart
  assert.deepStrictEqual(fs.readdirSync(JOB_ROOT), []);

  console.log('cleanup: all passed');
})().catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => fs.rmSync(base, { recursive: true, force: true }));
