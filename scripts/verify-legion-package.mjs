import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {existsSync, mkdirSync, mkdtempSync, writeFileSync} from 'node:fs';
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

const project = mkdtempSync(join(tmpdir(), 'legion-installed-'));
console.log('Installed-package smoke project: ' + project);
mkdirSync(join(project, 'source'));
writeFileSync(join(project, 'legions.von'), '{name: "release-check", members: []}\n');
writeFileSync(join(project, 'legion.von'), '{name: "release-check", artifact: "library", build: [{target: "wasm-node"}]}\n');
writeFileSync(join(project, 'source', 'primitive.v'), 'namespace std.primitive;\n[primitive("std::primitive::i32")] structure i32 { }\n');
const source = join(project, 'source', 'lib.v');
const writeBody = (body) => writeFileSync(source, 'namespace app;\n[export]\nmicro echo_value(value: i32) -> i32 {\n    return ' + body + '\n}\n');

function build(out) {
    const run = spawnSync(process.execPath, [cli, 'build', project, '--target', 'wasm-node', '--output', out], {
        cwd: project, encoding: 'utf8', timeout: 60_000,
    });
    assert.ifError(run.error);
    return run;
}

for (const [body, want, tag] of [['value', 42, 'identity'], ['31', 31, 'changed']]) {
    writeBody(body);
    const out = join(project, tag);
    const outcome = build(out);
    assert.equal(outcome.status, 0, outcome.stderr);
    const manifest = api.readExecutionManifest(out);
    assert.equal(manifest?.compiler_build_identity, expectedCompiler);
    assert.equal(manifest.target, api.NODE_WASM_TARGET);
    assert.equal(manifest.artifact_kind, 'library');
    assert.equal(manifest.library_exports.length, 1);
    const entry = api.resolveArtifactEntry(out);
    assert(entry?.legionMjs, 'missing Node glue from wasm-node library');
    assert.notEqual(entry.legionWasm, null, 'missing Wasm from wasm-node library');
    const module = await import(pathToFileURL(entry.legionMjs).href);
    assert.equal(await module.callExport(manifest.library_exports[0].logical_name, 42), want);
}

writeBody('unbound_name');
const rejected = join(project, 'rejected');
const outcome = build(rejected);
assert.notEqual(outcome.status, 0, 'invalid program unexpectedly compiled');
assert.match(outcome.stderr, /SMIR007|unbound_name/);
assert(!existsSync(join(rejected, 'run-contracts.txt')), 'failed build left an execution manifest');
console.log('Installed Legion built, ran, rebuilt and rejected Valkyrie source');
