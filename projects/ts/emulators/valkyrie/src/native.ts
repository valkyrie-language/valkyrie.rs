import {createRequire} from 'node:module';
import {arch, platform} from 'node:os';

export type LegionLibraryExport = {
    logicalName: string;
    sourceName: string;
    physicalArtifact: string;
    abi: string;
    /** 是否携带已冻结的载体签名；`false` 时 `parameters`/`returns` 无意义，消费侧必须在编组前拒绝。 */
    signatureAvailable: boolean;
    /** 形参宿主载体标签（`i64` / `i64[]` / `utf8`，按形参顺序）；未冻结时为空数组。 */
    parameters: string[];
    /** 形参声明名（按形参顺序，与 `parameters` 等长）；消费侧按名绑定用例字段。 */
    parameterNames: string[];
    /** 返回宿主载体标签（`i64` / `bool` / `utf8` / `i64[]` / `unit`）；未冻结时为空串。 */
    returns: string;
    /** 依赖模块名才能导入的宿主的冻结模块名（当前仅 `cpython`）；空串表示不依赖模块名。 */
    moduleName: string;
};

export type LegionExecutionManifestView = {
    schemaVersion: number;
    target: string;
    /** 产物种类：`binary` / `library`（由 Rust 权威 manifest 读取）。 */
    artifactKind: string;
    /** 库导出索引（逻辑名 + 物理产物）；非库产物为空数组。 */
    libraryExports: LegionLibraryExport[];
    semanticClosureHash: string | null;
    canonicalSurfaceHash: string | null;
    hostProviderBindingHash: string | null;
    primaryPhysicalEntry: string | null;
    primaryLogicalEntry: string | null;
    /** 产出该构建的编译器构建身份（manifest 工具链指纹 `compiler=` 段）；旧构建指纹缺少该段时为 null。 */
    compilerBuildIdentity: string | null;
};

export type LegionArtifactFreshness = {
    fresh: boolean;
    reason: string | null;
    /** 权威校验级别；正式复用只接受 `fully-verified`。 */
    level: 'fully-verified' | 'artifact-self-consistent' | 'stale';
};

export type LegionTestOutcome = {
    ok: boolean;
    error: string | null;
    passed: number;
    failed: number;
    skipped: number;
};

export type LegionPlanOptions = {
    projectDir: string;
    target?: string;
    win64NodeDelivery?: LegionWin64NodeDelivery;
};

export type LegionPlanOutcome = {
    ok: boolean;
    error?: string;
    project?: string;
    target?: string;
    workspaceRoot?: string;
    outputDir?: string;
    sourceCount: number;
    semanticGroupCount: number;
    dependencyCount: number;
    groups: {dependencyKey: string; fileCount: number}[];
};

export type LegionBuildOptions = {
    projectDir: string;
    target?: string;
    outputDir?: string;
    win64NodeDelivery?: LegionWin64NodeDelivery;
};

/** Trusted host configuration for the optional Win64 native heap. */
export type LegionWin64NodeDelivery = {
    runtimeArchive: string;
    runtimeSha256: string;
    linker: string;
    librarian: string;
    kernel32: string;
};

export type LegionBuildOutcome = {
    ok: boolean;
    error?: string;
    project?: string;
    target?: string;
    outputDir?: string;
    artifacts: string[];
    entrySymbol?: string;
};

export type AsgardStaticBuildOptions = {
    projectDir: string;
    entry: string;
    outputDir?: string;
    title?: string;
    base?: string;
    assetsDir?: string;
};

export type AsgardStaticBuildOutcome = {
    ok: boolean;
    error?: string;
    outputDir?: string;
    pagePath?: string;
    componentName?: string;
};

export type AsgardServeOptions = {
    root: string;
    base?: string;
    host?: string;
    port?: number;
};

export type AsgardServeOutcome = {
    ok: boolean;
    error?: string;
    address?: string;
};

/** `valkyrie-napi` 导出的结构化能力面。 */
type ValkyrieNativeAddon = {
    asgardServe(options: AsgardServeOptions): AsgardServeOutcome;
    asgardBuildStatic(options: AsgardStaticBuildOptions): AsgardStaticBuildOutcome;
    legionPlan(options: LegionPlanOptions): LegionPlanOutcome;
    legionBuild(options: LegionBuildOptions): LegionBuildOutcome;
    legionTest(projectDir: string, target?: string): LegionTestOutcome;
    legionCheckArtifactFresh(outputDir: string, expectedTarget: string, projectDir?: string, win64NodeDelivery?: LegionWin64NodeDelivery): LegionArtifactFreshness;
    legionReadExecutionManifest(outputDir: string): LegionExecutionManifestView | null;
    legionCompilerBuildIdentity(): string;
    legionToolchainFingerprint(): string;
    legionListOvmExports(module: string): string[];
    legionInvokeOvmExport(module: string, entry: string, argsJson: string): string;
};

const require = createRequire(import.meta.url);

/** Host triple used for platform-named native binaries (`valkyrie.<triple>.node`). */
export function platformTriple(): string {
    const os = platform();
    const cpu = arch();
    if (os === 'win32' && cpu === 'x64') return 'win32-x64-msvc';
    if (os === 'linux' && cpu === 'x64') return 'linux-x64-gnu';
    if (os === 'darwin' && cpu === 'arm64') return 'darwin-arm64';
    if (os === 'darwin' && cpu === 'x64') return 'darwin-x64';
    return `${os}-${cpu}`;
}

/** npm platform short id (`win32-x64`, …) from host OS. */
export function platformShort(triple: string = platformTriple()): string {
    if (triple.startsWith('win32-')) return 'win32-x64';
    if (triple.startsWith('linux-')) return 'linux-x64';
    if (triple === 'darwin-arm64') return 'darwin-arm64';
    if (triple === 'darwin-x64') return 'darwin-x64';
    return triple;
}

/** Host triple used for platform-named native binaries (`valkyrie.<triple>.node`). */
export function nativeBinaryName(triple: string = platformTriple()): string {
    return `valkyrie.${triple}.node`;
}

/** 当前宿主 OS/arch 的 npm 平台标识。 */
export function hostPlatformKey(): string {
    return `${platform()}-${arch()}`;
}

/** 宿主平台的绑定包名（`@nyar/valkyrie-<short>`）。 */
function platformPackageName(): string {
    return `@nyar/valkyrie-${platformShort()}`;
}

/** 平台包入口形态（`index.mjs`：default 导出绑定 + `nativePath`）。 */
type PlatformModule = {
    default?: ValkyrieNativeAddon;
    nativePath?: string;
};

/**
 * 只走 Node 模块解析加载平台包——`.node` 是模块，不做 fs 候选探测。
 */
function loadPlatformModule(): PlatformModule {
    const packageName = platformPackageName();
    try {
        return require(packageName) as PlatformModule;
    } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new Error(`valkyrie native addon not installed for ${packageName} (host ${hostPlatformKey()}). Run: node scripts/build.mjs napi\n${reason}`);
    }
}

/**
 * 原生 `.node` 路径，供子进程传递（legion host 的 `VALKYRIE_NATIVE` 注入）。
 *
 * `VALKYRIE_NATIVE` 覆盖解析结果：用于本地验证刚构建的 addon，与 harness 的
 * `VALKYRIE_ASGARD` 同型。
 */
export function resolveNativePath(): string {
    const override = process.env.VALKYRIE_NATIVE;
    if (override && override.trim().length > 0) return override;
    const nativePath = loadPlatformModule().nativePath;
    if (!nativePath) throw new Error(`${platformPackageName()} does not export \`nativePath\``);
    return nativePath;
}

let nativeAddon: ValkyrieNativeAddon | undefined;

/** 加载当前平台的 valkyrie-napi 绑定。 */
export function loadNative(): ValkyrieNativeAddon {
    if (nativeAddon) return nativeAddon;
    const override = process.env.VALKYRIE_NATIVE;
    if (override && override.trim().length > 0) {
        nativeAddon = require(override) as ValkyrieNativeAddon;
        return nativeAddon;
    }
    const platform = loadPlatformModule();
    nativeAddon = (platform.default ?? platform) as ValkyrieNativeAddon;
    return nativeAddon;
}

/** Asgard 静态站点交付（结构化 API，不经 argv；与 legion 正交面同型）。 */
export function asgardBuildStatic(options: AsgardStaticBuildOptions): AsgardStaticBuildOutcome {
    return loadNative().asgardBuildStatic(options);
}

/** Asgard 静态托管（阻塞调用；MIME 表由 Rust `asgard::serve` 持有）。 */
export function asgardServe(options: AsgardServeOptions): AsgardServeOutcome {
    return loadNative().asgardServe(options);
}

/** Legion `plan`（结构化 API，不经 argv）。 */
export function legionPlan(options: LegionPlanOptions): LegionPlanOutcome {
    return loadNative().legionPlan(options);
}

/** Legion `build`（结构化 API，不经 argv）。 */
export function legionBuild(options: LegionBuildOptions): LegionBuildOutcome {
    return loadNative().legionBuild(options);
}

/** Legion `test`（结构化 API）。 */
export function legionTest(projectDir: string, target?: string): LegionTestOutcome {
    return loadNative().legionTest(projectDir, target);
}
