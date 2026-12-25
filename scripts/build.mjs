#!/usr/bin/env node
/**
 * `valkyrie-napi` 原生绑定构建入口。
 *
 * 只构建 `projects/napi/valkyrie-napi` 并把产物复制到
 * `projects/ts/platforms/valkyrie-<short>/lib/valkyrie.<triple>.node`。
 *
 * Usage:
 *   node scripts/build.mjs napi
 *   node scripts/build.mjs napi --debug
 *   node scripts/build.mjs napi --all
 *   node scripts/build.mjs napi --local (development only)
 */

import {spawnSync} from 'node:child_process';
import {copyFileSync, existsSync, mkdirSync, readFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {resolveCompilerBuildIdentity} from './compiler-build-identity.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function declaredCompilerRevision() {
    const manifest = readFileSync(join(ROOT, 'Cargo.toml'), 'utf8');
    const declared = manifest.match(/^package-manager-legion\s*=\s*\{[^}]*rev\s*=\s*"([0-9a-f]{40})"/m)?.[1];
    if (!declared) {
        throw new Error('Legion dependency revision is missing from Cargo.toml');
    }
    return declared;
}

function resolveCompilerForTarget(triple, lockModeArgs, allowLocal) {
    const result = spawnSync('cargo', [
        'metadata', '--format-version', '1', '--filter-platform', triple, ...lockModeArgs,
    ], {cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024});
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error('Cargo could not resolve compiler dependencies: ' + result.stderr.trim());
    return resolveCompilerBuildIdentity(JSON.parse(result.stdout), declaredCompilerRevision(), {allowLocal});
}

/** @typedef {{ triple: string, packageDir: string, npmTriple: string, short: string }} NativeTarget */

const NATIVE_TARGETS = [
    {triple: 'x86_64-pc-windows-msvc', packageDir: 'valkyrie-win32-x64', npmTriple: 'win32-x64-msvc', short: 'win32-x64'},
    {triple: 'x86_64-unknown-linux-gnu', packageDir: 'valkyrie-linux-x64', npmTriple: 'linux-x64-gnu', short: 'linux-x64'},
    {triple: 'x86_64-apple-darwin', packageDir: 'valkyrie-darwin-x64', npmTriple: 'darwin-x64', short: 'darwin-x64'},
    {triple: 'aarch64-apple-darwin', packageDir: 'valkyrie-darwin-arm64', npmTriple: 'darwin-arm64', short: 'darwin-arm64'},
];

function parseArgs(argv) {
    const flags = argv.filter((arg) => arg.startsWith('-'));
    const positionals = argv.filter((arg) => !arg.startsWith('-'));
    return {
        mode: positionals.find((arg) => arg === 'napi') ?? 'napi',
        all: flags.includes('--all'),
        debug: flags.includes('--debug'),
        local: flags.includes('--local'),
    };
}

function run(command, args, extraEnv) {
    const result = spawnSync(command, args, {
        cwd: ROOT,
        stdio: 'inherit',
        env: {...process.env, ...extraEnv},
    });
    if ((result.status ?? 1) !== 0) {
        process.exit(result.status ?? 1);
    }
}

function hostTriple() {
    if (process.platform === 'win32' && process.arch === 'x64') return 'x86_64-pc-windows-msvc';
    if (process.platform === 'darwin') return process.arch === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin';
    if (process.platform === 'linux' && process.arch === 'x64') return 'x86_64-unknown-linux-gnu';
    throw new Error('Unsupported build host: ' + process.platform + '-' + process.arch);
}

function selectTargets(targets, all) {
    if (all) return targets;
    const forced = process.env.VALKYRIE_NATIVE_TARGET;
    if (forced) {
        const hit = targets.find((target) => target.short === forced || target.triple === forced);
        if (hit) return [hit];
        throw new Error('Unknown VALKYRIE_NATIVE_TARGET: ' + forced);
    }
    const host = hostTriple();
    const exact = targets.find((target) => target.triple === host);
    if (!exact) throw new Error('No Legion native package for host ' + host);
    return [exact];
}

function nativeArtifact(triple, release) {
    const profile = release ? 'release' : 'debug';
    const dir = join(ROOT, 'target', triple, profile);
    const file = triple.includes('windows') ? 'valkyrie_napi.dll'
        : triple.includes('apple') ? 'libvalkyrie_napi.dylib' : 'libvalkyrie_napi.so';
    const artifact = join(dir, file);
    if (!existsSync(artifact)) throw new Error('Missing native build artifact: ' + artifact);
    return artifact;
}

function buildNapi(opts) {
    const release = !opts.debug;
    const targets = selectTargets(NATIVE_TARGETS, opts.all);
    const lockModeArgs = opts.local ? ['--offline'] : ['--locked'];
    for (const target of targets) {
        const {triple} = target;
        const profile = release ? ['--release'] : [];
        const compiler = resolveCompilerForTarget(triple, lockModeArgs, opts.local);
        const extraEnv = {NYAR_COMPILER_BUILD_ID: compiler.identity};
        console.log('Compiler: ' + compiler.identity + ' (' + compiler.kind + ')');
        console.log(`\n→ ${triple} → projects/ts/platforms/${target.packageDir}`);
        run('cargo', ['build', ...lockModeArgs, ...profile, '--target', triple, '-p', 'valkyrie-napi', '--target-dir', join(ROOT, 'target')], extraEnv);

        const source = nativeArtifact(triple, release);
        const destination = join(ROOT, 'projects', 'ts', 'platforms', target.packageDir, 'lib', `valkyrie.${target.npmTriple}.node`);
        mkdirSync(dirname(destination), {recursive: true});
        copyFileSync(source, destination);
        console.log(`  copied lib/valkyrie.${target.npmTriple}.node`);
    }
}

const opts = parseArgs(process.argv.slice(2));
if (opts.mode === 'napi') {
    buildNapi(opts);
} else {
    console.error(`unsupported mode '${opts.mode}' (only 'napi' is published from this repository)`);
    process.exit(1);
}

console.log('\nbuild complete');
