import { randomUUID } from 'node:crypto';

const compilerRepository = 'https://github.com/oovm/rust-boost';
const compilerPackages = ['package-manager-legion', 'language-valkyrie', 'data-text-valkyrie'];

export function resolveCompilerBuildIdentity(metadata, revision, { allowLocal = false } = {}) {
    if (!/^[a-f0-9]{40}$/.test(revision)) throw new Error('Expected a complete compiler Git revision');
    const packages = new Map(metadata.packages.map(dependency => [dependency.id, dependency]));
    const nodes = new Map(metadata.resolve.nodes.map(node => [node.id, node]));
    const native = metadata.workspace_members.filter(id => packages.get(id)?.name === 'valkyrie-napi');
    if (native.length !== 1) throw new Error('Expected one valkyrie-napi workspace package');
    const pending = [...native];
    const visited = new Set();
    const compilerSources = [];
    while (pending.length) {
        const id = pending.pop();
        if (visited.has(id)) continue;
        visited.add(id);
        const dependency = packages.get(id);
        if (compilerPackages.includes(dependency.name) || dependency.source?.startsWith('git+' + compilerRepository + '?')) {
            compilerSources.push({ package: dependency.name, source: dependency.source });
        }
        for (const edge of nodes.get(id).deps) {
            if (edge.dep_kinds.some(kind => kind.kind !== 'dev')) pending.push(edge.pkg);
        }
    }
    for (const name of compilerPackages) {
        if (compilerSources.filter(dependency => dependency.package === name).length !== 1) {
            throw new Error('Expected one resolved compiler dependency: ' + name);
        }
    }
    compilerSources.sort((left, right) => left.package.localeCompare(right.package));
    const expected = 'git+' + compilerRepository + '?rev=' + revision + '#' + revision;
    if (compilerSources.every(dependency => dependency.source === expected)) {
        return { identity: revision, kind: 'locked-git', compilerSources };
    }
    if (allowLocal && compilerSources.some(dependency => dependency.source === null)
        && compilerSources.every(dependency => dependency.source === null || dependency.source === expected)) {
        // A dirty checkout has no reusable version identity. Never collide with the pinned seed.
        return { identity: 'local-' + randomUUID(), kind: 'local', compilerSources };
    }
    throw new Error('Cargo did not resolve the pinned compiler sources: ' + JSON.stringify(compilerSources));
}
