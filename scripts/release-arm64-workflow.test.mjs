import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

const workflow = readFileSync(new URL('../.github/workflows/release-arm64.yml', import.meta.url), 'utf8')

// Read this workflow's job and step boundaries without evaluating Actions expressions.
function jobsFrom(text) {
  const jobs = []
  for (const match of text.matchAll(/^  ([\w-]+):\n([\s\S]*?)(?=^  [\w-]+:|$(?![\s\S]))/gm)) {
    const [, name, body] = match
    const steps = []
    for (const row of body.matchAll(/^      - (.*)\n([\s\S]*?)(?=^      - |$(?![\s\S]))/gm)) {
      const source = row[1] + '\n' + row[2]
      const run = source.match(/(?:^|\n)        run: \|\n([\s\S]*?)(?=^        \S|$(?![\s\S]))/m)
      const script = run?.[1].split('\n').map(line => line.startsWith('          ') ? line.slice(10) : line).join('\n')
      steps.push({ source, script, action: source.match(/\buses: ([^\s]+)/)?.[1] })
    }
    jobs.push({ name, body, steps })
  }
  return jobs.filter(job => job.steps.length)
}

const jobs = jobsFrom(workflow)
const build = jobs.find(job => job.name === 'build')
const publish = jobs.find(job => job.name === 'publish')
const scripts = jobs.flatMap(job => job.steps.filter(step => step.script).map(step => step.script))
const scriptUsing = (job, command) => {
  const matches = job.steps.filter(step => step.script?.includes(command))
  assert.equal(matches.length, 1, command)
  return matches[0].script
}

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'release-arm64-test-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  return directory
}

function bash(script, directory, env = {}) {
  return spawnSync('bash', ['--noprofile', '--norc', '-c', script], {
    cwd: directory, encoding: 'utf8', env: { ...process.env, ...env },
  })
}

test('all workflow run blocks parse as Bash and dispatch data stays in environment', () => {
  assert.deepEqual(jobs.map(job => job.name), ['build', 'publish'])
  assert.ok(scripts.length >= 10)
  for (const script of scripts) {
    const result = spawnSync('bash', ['-n'], { input: script, encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    assert.ok(!script.includes('${{'), 'Actions input must be passed through env')
  }
})

test('one ARM64 production entry owns packaging and publish alone receives write permission', () => {
  const commands = scripts.flatMap(script => script.split('\n')).filter(line => /^node scripts\/build-apk[^ ]*\.mjs /.test(line))
  assert.deepEqual(commands, ["node scripts/build-apk.mjs --abi arm64 --suffix ''"])
  assert.ok(!build.body.includes('contents: write'))
  assert.equal((workflow.match(/contents: write/g) ?? []).length, 1)
  assert.match(publish.body, /permissions:\n      contents: write/)
  assert.match(publish.body, /needs: \[build\]/)
  const identity = scriptUsing(build, 'GITHUB_WORKFLOW_SHA')
  for (const variable of ['GITHUB_SHA', 'GITHUB_WORKFLOW_SHA', 'GITHUB_REF']) {
    assert.ok(identity.includes(variable), variable)
  }
})

test('final badging verifier accepts exact release identity and rejects every changed field', t => {
  const directory = fixture(t)
  const script = scriptUsing(build, 'aapt2" dump badging')
  const python = script.match(/python3 - <<'PY'\n([\s\S]*?)\nPY/)[1]
  const good = "package: name='com.dsharnessmobile.shell' versionCode='96' versionName='0.15.1'\nnative-code: 'arm64-v8a'\n"
  const invalid = [
    good.replace('com.dsharnessmobile.shell', 'com.example.other'),
    good.replace("versionCode='96'", "versionCode='95'"),
    good.replace("versionName='0.15.1'", "versionName='0.15.1-test'"),
    good.replace("'arm64-v8a'", "'arm64-v8a' 'x86_64'"),
    good.replace("'arm64-v8a'", "'x86_64'"),
    good + 'application-debuggable\n',
    '',
  ]
  for (const [index, text] of [good, ...invalid].entries()) {
    writeFileSync(join(directory, 'apk-badging.txt'), text)
    const result = spawnSync('python3', ['-c', python], { cwd: directory, encoding: 'utf8' })
    assert.equal(result.status === 0, index === 0, result.stderr)
  }
  for (const gate of ['check-apk-signatures.mjs', 'check-apk-form.mjs', 'check-snapshot-pin.py', 'check-native-linux-loader.mjs']) {
    assert.ok(script.includes(gate), gate)
  }
})

test('delivery artifact is SHA-bound and failed jobs retain logs and test evidence', () => {
  const upload = build.steps.filter(step => step.action === 'actions/upload-artifact@v4')
  const download = publish.steps.find(step => step.action === 'actions/download-artifact@v4')
  const delivery = upload.find(step => !step.source.includes('always()'))
  const artifactName = source => source.match(/^          name: (.+)$/m)?.[1]
  assert.equal(artifactName(delivery.source), artifactName(download.source))
  assert.ok(artifactName(delivery.source).includes('${{ github.sha }}'))
  const evidence = upload.find(step => step.source.includes('always()'))
  for (const path of ['release-arm64-build.log', '.deploy-tmp/plugin-test-logs/', 'app/build/test-results/', 'app/build/reports/']) {
    assert.ok(evidence.source.includes(path), path)
  }
  assert.match(delivery.source, /release-arm64\/notes\.md/)
  const verify = scriptUsing(publish, 'sha256sum --check')
  assert.ok(verify.includes('--strict SHA256SUMS'))
  assert.ok(verify.includes('.commit == $sha'))
  const manifest = scriptUsing(build, 'sha256sum dsh-mobile-apk-v0.15.1-arm64.apk')
  assert.match(manifest, /source\.json notes\.md > SHA256SUMS/)
})

test('publish checksum command rejects changed or missing APK bytes', t => {
  const directory = fixture(t)
  const assets = join(directory, 'release-arm64')
  mkdirSync(assets)
  const name = 'dsh-mobile-apk-v0.15.1-arm64.apk'
  const bytes = Buffer.from('verified APK fixture')
  const hash = createHash('sha256').update(bytes).digest('hex')
  writeFileSync(join(assets, 'SHA256SUMS'), `${hash}  ${name}\n`)
  const command = scriptUsing(publish, 'sha256sum --check').split('\n')
    .find(line => line.includes('sha256sum --check'))
  writeFileSync(join(assets, name), bytes)
  assert.equal(bash(command, directory).status, 0)
  writeFileSync(join(assets, name), 'modified APK')
  assert.notEqual(bash(command, directory).status, 0)
  rmSync(join(assets, name))
  assert.notEqual(bash(command, directory).status, 0)
})

test('publishing refuses existing releases and wrong tags, and only promotes after successful upload', t => {
  const directory = fixture(t)
  const script = scriptUsing(publish, 'gh release create')
  // All external operations are local shell doubles. No credentials or network are used.
  const doubles = `
    gh() {
      printf 'gh %s\\n' "$*" >> "$CALLS"
      if [[ "$1 $2" == 'api --paginate' ]]; then printf '%s' "$EXISTING_RELEASE"; fi
      if [[ "$1 $2" == 'release create' && "$UPLOAD_FAIL" == true ]]; then return 1; fi
    }
    git() { printf '%s' "$TAG_REFS"; }
    jq() { printf '{}'; }
    bash() { printf 'verify-tag\\n' >> "$CALLS"; [[ "$WRONG_TAG" != true ]]; }
  `
  const cases = [
    { existing: 'v0.15.1\n', tag: '', wrong: false, uploadFail: false, success: false, created: false },
    { existing: '', tag: 'existing-tag', wrong: true, uploadFail: false, success: false, created: false },
    { existing: '', tag: 'existing-tag', wrong: false, uploadFail: true, success: false, created: true },
    { existing: '', tag: '', wrong: false, uploadFail: false, success: true, created: true },
  ]
  for (const [index, row] of cases.entries()) {
    const calls = join(directory, `calls-${index}`)
    writeFileSync(calls, '')
    const result = bash(doubles + script, directory, {
      RUNNER_TEMP: directory, CALLS: calls, EXISTING_RELEASE: row.existing, TAG_REFS: row.tag,
      WRONG_TAG: String(row.wrong), UPLOAD_FAIL: String(row.uploadFail),
      EXPECTED_SHA: 'a'.repeat(40), GH_REPO: 'example/project',
    })
    assert.equal(result.status === 0, row.success, result.stderr)
    const operations = readFileSync(calls, 'utf8')
    assert.equal(operations.includes('gh release create '), row.created)
    assert.equal(operations.includes('gh release edit v0.15.1 --draft=false --latest'), row.success)
    assert.ok(!operations.includes('--clobber'))
    if (row.created) {
      const create = operations.split('\n').find(line => line.startsWith('gh release create '))
      for (const asset of ['dsh-mobile-apk-v0.15.1-arm64.apk', 'SHA256SUMS', 'source.json']) {
        assert.ok(create.includes(asset), asset)
      }
      assert.match(script, /--notes-file release-arm64\/notes\.md/)
      assert.ok(create.includes('--target ' + 'a'.repeat(40)))
      assert.ok(operations.indexOf('verify-tag') < operations.indexOf('gh release create '))
    }
  }
})

 test('source verification handles detached checkout before staging and LFS access', () => {
  const verify = build.steps.findIndex(step => step.script?.includes('GITHUB_WORKFLOW_SHA'))
  const stage = build.steps.findIndex(step => step.script?.includes('stage-release-cua.mjs'))
  const cache = build.steps.findIndex(step => step.action === 'actions/cache@v4')
  assert.ok(verify >= 0 && verify < stage && stage < cache)
  assert.match(build.steps[verify].script, /refs\/remotes\/origin\/main\^\{commit\}/)
  assert.match(build.steps[stage].script, /export DSH_RELEASE_0151=true/)
  for (const value of ['applicationId', 'com\\.dsharnessmobile\\.shell', '0.4.0-rc.1', '0.15.1', "'96'"]) {
    assert.ok(build.steps[stage].script.includes(value), value)
  }
  assert.match(build.steps[stage].script, /export DSH_RELEASE_0151=true/)
  assert.ok(build.steps[stage].script.indexOf('export DSH_RELEASE_0151=true') < build.steps[stage].script.indexOf('stage-release-cua.mjs'))
  assert.ok(!workflow.includes('v0.16.0'))
})
