import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const [installDir, expectedCompiler] = process.argv.slice(2);
assert(installDir && /^[a-f0-9]{40}$/.test(expectedCompiler), 'Pass the install directory and the pinned Boost revision');
assert(!process.env.VALKYRIE_NATIVE, 'The release check must load the installed platform package');

const installed = resolve(installDir);
const require = createRequire(join(installed, 'package.json'));
const packageDir = join(installed, 'node_modules', '@nyar', 'valkyrie');
const cli = join(packageDir, 'bin', 'legion.mjs');
const api = await import(pathToFileURL(require.resolve('@nyar/valkyrie/legion')).href);
assert.equal(api.legionCompilerBuildIdentity(), expectedCompiler);

function hostTargetTriple() {
    const arch = {x64: 'x86_64', arm64: 'aarch64'}[process.arch];
    assert(arch, 'Unsupported host architecture for native release verification: ' + process.arch);
    if (process.platform === 'win32') return arch + '-pc-windows-msvc';
    if (process.platform === 'linux') return arch + '-unknown-linux-gnu';
    if (process.platform === 'darwin') return arch + '-apple-macos';
    assert.fail('Unsupported host platform for native release verification: ' + process.platform);
}

function hostPlatformTag() {
    const arch = {x64: 'x64', arm64: 'arm64'}[process.arch];
    assert(arch, 'Unsupported host architecture for platform tag: ' + process.arch);
    if (process.platform === 'win32') return 'win32-' + arch + '-msvc';
    if (process.platform === 'linux') return 'linux-' + arch + '-gnu';
    if (process.platform === 'darwin') return 'darwin-' + arch;
    assert.fail('Unsupported host platform for platform tag: ' + process.platform);
}

const project = mkdtempSync(join(tmpdir(), 'legion-installed-'));
console.log('Installed-package smoke project: ' + project);
mkdirSync(join(project, 'source'));
writeFileSync(join(project, 'legions.von'), '{name: "release-check", members: []}\n');
writeFileSync(
    join(project, 'legion.von'),
    '{name: "release-check", artifact: "library", build: [{target: "wasm"}, {target: "' + hostTargetTriple() + '"}]}\n',
);
writeFileSync(join(project, 'source', 'primitive.v'), 'namespace std.primitive;\n[primitive("std::primitive::i32")] structure i32 { }\n[primitive("std::primitive::i64")] structure i64 { }\n');
const source = join(project, 'source', 'lib.v');
const writeBody = (body) => writeFileSync(source, 'namespace app;\n[export]\nmicro echo_value(value: i64) -> i64 {\n    return ' + body + '\n}\n');

function build(target, out) {
    const run = spawnSync(process.execPath, [cli, 'build', project, '--target', target, '--output', out], {
        cwd: project, encoding: 'utf8', timeout: 60_000,
    });
    assert.ifError(run.error);
    return run;
}

for (const [body, want, tag] of [['value', 42n, 'identity'], ['31', 31n, 'changed']]) {
    writeBody(body);
    const out = join(project, tag);
    const outcome = build('wasm', out);
    assert.equal(outcome.status, 0, outcome.stderr);
    const manifest = api.readExecutionManifest(out);
    assert.equal(manifest?.compiler_build_identity, expectedCompiler);
    assert.equal(manifest.target, api.WASM_TARGET);
    assert.equal(manifest.artifact_kind, 'library');
    assert.equal(manifest.library_exports.length, 1);
    const entry = api.resolveArtifactEntry(out);
    assert(entry?.legionMjs, 'missing Node glue from wasm library');
    assert.notEqual(entry.legionWasm, null, 'missing Wasm from wasm library');
    const module = await import(pathToFileURL(entry.legionMjs).href);
    assert.equal(await module.callExport(manifest.library_exports[0].logical_name, 42n), want);
}

// 原生 `.node → .node`：已安装 Legion 必须能直接产出并装载宿主平台原生扩展。
writeBody('value');
const nativeOut = join(project, 'native');
const nativeBuild = build('node', nativeOut);
assert.equal(nativeBuild.status, 0, nativeBuild.stderr);
const nativeManifest = api.readExecutionManifest(nativeOut);
assert.equal(nativeManifest?.compiler_build_identity, expectedCompiler);
assert.equal(nativeManifest.artifact_kind, 'library');
assert.equal(nativeManifest.library_exports.length, 1);
const nativeArtifactName = 'release-check.' + hostPlatformTag() + '.node';
const nativeArtifact = readdirSync(nativeOut).find((name) => name === nativeArtifactName);
assert(nativeArtifact, 'missing platform-tagged native extension ' + nativeArtifactName + ' in ' + nativeOut);
const nativeAddon = require(join(nativeOut, nativeArtifact));
assert.equal(nativeAddon.echoValue(42n), 42n);

writeBody('unbound_name');
const rejected = join(project, 'rejected');
const outcome = build('wasm', rejected);
assert.notEqual(outcome.status, 0, 'invalid program unexpectedly compiled');
assert.match(outcome.stderr, /SMIR007|unbound_name/);
assert(!existsSync(join(rejected, 'run-contracts.txt')), 'failed build left an execution manifest');
console.log('Installed Legion built Wasm, built and loaded native Node extension, rebuilt and rejected Valkyrie source');
