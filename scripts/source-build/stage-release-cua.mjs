// Authorize the first ARM64 release to stage managed CUA in its own checkout.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { checkBuildPin } from './check-build-pin.mjs'
import { shellIdentity } from './shell-identity.mjs'

export function checkReleaseCua(root, env = process.env) {
  const repo = 'fengyuguohou/dsh-mobile-apk'
  const ref = 'refs/heads/main'
  const sha = env.EXPECTED_SHA
  assert(env.GITHUB_ACTIONS === 'true' && env.GITHUB_EVENT_NAME === 'workflow_dispatch'
    && env.GITHUB_REPOSITORY === repo && env.GITHUB_REF === ref
    && env.GITHUB_WORKFLOW_REF === `${repo}/.github/workflows/release-arm64.yml@${ref}`
    && /^[a-f0-9]{40}$/.test(sha) && sha === env.GITHUB_SHA && sha === env.GITHUB_WORKFLOW_SHA,
  'managed release requires the pinned ARM64 release workflow, main and source SHA')
  assert(!Object.keys(env).some(key => /^(?:DSH_RC2_|DSH_(?:LOCAL_)?PREVIEW_3$)/.test(key) && env[key] === 'true'),
    'managed release cannot mix candidate switches')
  assert.equal(realpathSync(root), realpathSync(resolve(import.meta.dirname, '../..')))
  const git = (...args) => execFileSync('git', ['--no-optional-locks', ...args], { cwd: root, encoding: 'utf8' }).trim()
  assert.equal(git('rev-parse', 'HEAD'), sha, 'wrong managed release checkout')
  assert.equal(git('rev-parse', 'refs/remotes/origin/main^{commit}'), sha, 'wrong managed release branch')
  assert.equal(git('status', '--porcelain=v1', '--untracked-files=no'), '', 'release CUA requires a clean tracked checkout')
  const gradle = readFileSync(resolve(root, 'app/build.gradle.kts'), 'utf8')
  assert.match(gradle, /^\s*applicationId = "com\.dsharnessmobile\.shell"\s*$/m)
  assert.deepEqual(shellIdentity('', '', gradle), { versionName: '0.15.1', versionCode: 96 })
  const lock = checkBuildPin()
  assert.equal(lock.version, '0.4.0-rc.1')
  return lock
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  import('../../plugins/dsh-android-phone-control/cua-rc2/stage.mjs').then(({ stageRelease }) => {
    console.log('Staged ARM64 release Android CUA:', stageRelease(resolve(import.meta.dirname, '../..')))
  }).catch(error => {
    console.error(error)
    process.exitCode = 1
  })
}
