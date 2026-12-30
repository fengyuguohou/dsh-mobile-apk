import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { auditArchiveListing, classifyTarget } from './check-profile-undici-resolution.mjs'

const scripts = dirname(fileURLToPath(import.meta.url))
const prefix = '/data/user/0/com.harness.shell/files/usr'
const engineUndici = 'usr/lib/node_modules/@deepseek-ai/dsh/node_modules/undici'

test('新应用绝对 undici 链与相对链都解析到归档 usr 树', () => {
  for (const target of [prefix + engineUndici.slice(3), '/data/data/com.harness.shell/files/' + engineUndici, '../../../../' + engineUndici]) {
    const result = auditArchiveListing([
      'lrwxrwxrwx 0 0 0 0 Jan 1 00:00 home/.dsh/profiles/node_modules/undici -> ' + target,
      '-rw-r--r-- 0 0 0 10 Jan 1 00:00 ' + engineUndici + '/package.json',
    ].join('\n'), () => '{"version":"8.11.2"}')
    assert.equal(result.pass, true, JSON.stringify(result.reasons))
    assert.equal(result.detail.resolved, engineUndici)
  }
  assert.equal(classifyTarget('', '/data/data/com.dsharnessmobile.shell/files/' + engineUndici).form, 'other')
})

test('shebang 将旧基座与 Termux 脚本重定位到新应用前缀且保持幂等', () => {
  const root = mkdtempSync(join(tmpdir(), 'snapshot-prefix-'))
  try {
    const bin = join(root, 'bin')
    mkdirSync(bin)
    const sources = ['/data/data/com.termux/files/usr', '/data/user/0/com.termux/files/usr', '/data/data/com.dsharnessmobile.shell/files/usr', '/data/user/0/com.dsharnessmobile.shell/files/usr', '/data/user/10/com.dsharnessmobile.shell/files/usr']
    for (const [index, source] of sources.entries()) writeFileSync(join(bin, 'script-' + index), '#!' + source + '/bin/env node\nconsole.log(123)\n')
    writeFileSync(join(bin, 'bare'), '#!/usr/bin/env node\nconsole.log(456)\n')
    for (let pass = 0; pass < 2; pass++) {
      const run = spawnSync('python3', [join(scripts, 'fix-shebang.py'), root], { encoding: 'utf8' })
      assert.equal(run.status, 0, run.stderr)
      for (const name of ['bare', ...sources.map((_, index) => 'script-' + index)]) {
        assert.equal(readFileSync(join(bin, name), 'utf8').split('\n')[0], '#!' + prefix + '/bin/env node')
      }
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
