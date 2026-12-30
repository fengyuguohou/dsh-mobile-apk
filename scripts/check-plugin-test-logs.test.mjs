import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const gate = readFileSync(new URL('./check-plugin-tests.mjs', import.meta.url), 'utf8')
const source = gate.match(/^function writePluginTestFailureLog\([\s\S]*?^}/m)?.[0]
assert.ok(source, 'the actual gate must supply the tested log writer')

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'plugin-test-log-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const messages = []
  const write = runInNewContext('(' + source + ')', {
    ROOT: root, join, mkdirSync, writeFileSync,
    console: { error: message => messages.push(message) },
  })
  return { root, write, messages }
}

test('failed plugin output preserves both complete streams and prints the artifact path', t => {
  const { root, write, messages } = fixture(t)
  const stdout = 'first failure\n' + 'diagnostic\n'.repeat(1000) + 'last stdout\n'
  const stderr = '\u001b[31mfirst stderr\u001b[0m\n' + 'error\n'.repeat(1000)
  const path = write('dsh-plugin', { stdout, stderr })
  assert.equal(path, join(root, '.deploy-tmp', 'plugin-test-logs', 'dsh-plugin.log'))
  assert.equal(readFileSync(path, 'utf8'), stdout + stderr)
  assert.ok(messages.some(message => message.includes(path)))
})

test('plugin names remain within the log directory and retain distinct identities', t => {
  const { root, write } = fixture(t)
  const names = ['../../scope/plugin', '..\\..\\scope\\plugin', '@scope/plugin', 'scope-plugin', '', '%2F']
  const paths = names.map(name => write(name, { stdout: name }))
  assert.equal(new Set(paths).size, names.length)
  for (const [index, path] of paths.entries()) {
    assert.equal(dirname(path), join(root, '.deploy-tmp', 'plugin-test-logs'))
    assert.equal(readFileSync(path, 'utf8'), names[index])
  }
})

test('unavailable output and log write errors retain the original gate decision', t => {
  const { root, write, messages } = fixture(t)
  assert.equal(readFileSync(write('empty', {}), 'utf8'), '')
  const blocked = join(root, 'regular-file')
  writeFileSync(blocked, '')
  assert.equal(write('failure', { stdout: 'failed' }, blocked), null)
  assert.ok(messages.some(message => message.startsWith('WARN')))
})
