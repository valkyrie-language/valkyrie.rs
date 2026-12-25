import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveCompilerBuildIdentity } from './compiler-build-identity.mjs';

const revision = 'a'.repeat(40);
const pinned = 'git+https://github.com/oovm/rust-boost?rev=' + revision + '#' + revision;

function graph(legionSource, languageSource) {
    const packages = [
        { id: 'native', name: 'valkyrie-napi', source: null },
        { id: 'legion', name: 'package-manager-legion', source: legionSource },
        { id: 'language', name: 'language-valkyrie', source: languageSource },
        { id: 'parser', name: 'data-text-valkyrie', source: pinned },
        { id: 'fixture', name: 'language-valkyrie', source: null },
    ];
    const edge = (pkg, kind = null) => ({ pkg, dep_kinds: [{ kind }] });
    return {
        packages, workspace_members: ['native', 'fixture'],
        resolve: { nodes: [
            { id: 'native', deps: [edge('legion'), edge('fixture', 'dev')] },
            { id: 'legion', deps: [edge('language')] },
            { id: 'language', deps: [edge('parser')] },
            { id: 'parser', deps: [] },
        ] },
    };
}

test('validates the compiler graph used by N-API, excluding fixture dependencies', () => {
    assert.equal(resolveCompilerBuildIdentity(graph(pinned, pinned), revision).identity, revision);
    assert.throws(() => resolveCompilerBuildIdentity(graph(pinned, pinned.replace(/a$/, 'b')), revision), /pinned compiler sources/);
});

test('a resolved path override cannot identify itself as the pinned seed', () => {
    const local = graph(null, null);
    assert.throws(() => resolveCompilerBuildIdentity(local, revision), /pinned compiler sources/);
    const first = resolveCompilerBuildIdentity(local, revision, { allowLocal: true });
    const second = resolveCompilerBuildIdentity(local, revision, { allowLocal: true });
    assert.equal(first.kind, 'local');
    assert.match(first.identity, /^local-/);
    assert.notEqual(first.identity, second.identity);
});
