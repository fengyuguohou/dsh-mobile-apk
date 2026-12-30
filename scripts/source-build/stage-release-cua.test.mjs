import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'

test('ARM64 release stages a pinned detached main checkout without a receipt', async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'dsh-release-cua-')))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const pin = JSON.parse(readFileSync(new URL('./harness-040rc1.json', import.meta.url)))
  const plugin = 'plugins/dsh-android-phone-control/'
  const profile = 'scripts/profile-web.cordis.patch.yml'
  for (const path of [
    'app/build.gradle.kts', profile, 'scripts/contract.json', 'scripts/resolve-version-suffix.mjs',
    'scripts/lib/overlay-abi.mjs', 'scripts/snapshot-config/engine-overlay.json', 'scripts/snapshot-config/snapshot-runtime.json',
    ...['check-build-pin.mjs', 'check-cua95-dispatch.mjs', 'harness-candidate.mjs', 'harness-040rc1.json',
      'shell-identity.mjs', 'shell-test-profiles.json', 'stage-release-cua.mjs', 'preview-cua-stage.mjs',
      'android-node-candidate.json'].map(file => 'scripts/source-build/' + file),
    'scripts/patches/upstream/pi-ai-' + pin.piAi + '.patch',
    ...['package.json', 'tsconfig.json', 'src/index.ts', 'cua-rc2/package.json', 'cua-rc2/stage.mjs',
      'cua-rc2/index.mjs', 'cua-rc2/virtual.mjs', 'cua-rc2/production.mjs'].map(file => plugin + file),
  ]) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    cpSync(new URL('../../' + path, import.meta.url), join(root, path), { recursive: true })
  }
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  git('init', '-q')
  git('add', '.')
  git('-c', 'user.email=test@example.invalid', '-c', 'user.name=Test', 'commit', '-qm', 'release fixture')
  const sha = git('rev-parse', 'HEAD')
  git('update-ref', 'refs/remotes/origin/main', sha)
  git('checkout', '-q', '--detach', sha)
  const repo = 'fengyuguohou/dsh-mobile-apk'
  const env = { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REPOSITORY: repo,
    GITHUB_REF: 'refs/heads/main', GITHUB_WORKFLOW_REF: repo + '/.github/workflows/release-arm64.yml@refs/heads/main',
    EXPECTED_SHA: sha, GITHUB_SHA: sha, GITHUB_WORKFLOW_SHA: sha, DSH_RELEASE_0151: 'true' }
  const { stageRelease, stage } = await import(pathToFileURL(join(root, plugin, 'cua-rc2/stage.mjs')))
  const { previewCuaStage } = await import(pathToFileURL(join(root, 'scripts/source-build/preview-cua-stage.mjs')))
  for (const invalid of [{ EXPECTED_SHA: '0'.repeat(40) }, { GITHUB_WORKFLOW_SHA: '0'.repeat(40) },
    { GITHUB_REF: 'refs/tags/v0.15.1' }, { GITHUB_WORKFLOW_REF: 'another' }, { DSH_RC2_CUA_LOCAL: 'true' }]) {
    assert.throws(() => stageRelease(root, { ...env, ...invalid }), /managed release/)
  }
  assert.throws(() => stage(root, 'virtual-1', false, true, true), /source checkout/)
  assert.throws(() => previewCuaStage(root, 'arm64', env), /managed phone provider entry/)
  assert.equal(stageRelease(root, env), join(root, profile))
  assert.throws(() => stageRelease(root, env), /clean tracked checkout/)
  assert.equal(previewCuaStage(root, 'arm64', env), true)
  appendFileSync(join(root, profile), '\n  traceTimings: true\n')
  assert.throws(() => previewCuaStage(root, 'arm64', env), /without timing traces/)
  assert.throws(() => previewCuaStage(root, 'x86_64', env), /arm64/)
  assert.throws(() => previewCuaStage(root, 'arm64', { ...env, GITHUB_WORKFLOW_SHA: '0'.repeat(40) }), /managed release/)
})
