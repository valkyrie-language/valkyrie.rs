//! 执行清单、`legion test` 与内嵌 OVM 调用（不经 argv、不定位外部 CLI）。

use std::path::PathBuf;

use napi::bindgen_prelude::*;
use napi_derive::napi;

use crate::product_api::LegionWin64NodeDelivery;

/// execution manifest 摘要（JSON 友好）。
#[napi(object)]
pub struct LegionExecutionManifestView {
    /// schema 版本。
    pub schema_version: u32,
    /// canonical target 字符串。
    pub target: String,
    /// 产物种类：`binary` / `library`。
    pub artifact_kind: String,
    /// 库导出索引（逻辑名 + 物理产物）；非库产物为空。
    pub library_exports: Vec<LegionLibraryExport>,
    /// 语义闭包哈希。
    pub semantic_closure_hash: Option<String>,
    /// 规范表面哈希。
    pub canonical_surface_hash: Option<String>,
    /// host provider 绑定哈希。
    pub host_provider_binding_hash: Option<String>,
    /// 首个 run contract 物理入口。
    pub primary_physical_entry: Option<String>,
    /// 首个 run contract 逻辑入口。
    pub primary_logical_entry: Option<String>,
    /// 产出该构建的编译器构建身份；旧构建缺少该段时为 `null`。
    pub compiler_build_identity: Option<String>,
}

/// 库导出索引条目（源码名 + 目标公开名 + 物理产物 + ABI 合同标签 + 载体签名）。
#[napi(object)]
pub struct LegionLibraryExport {
    /// 逻辑导出名（目标命名合同投影后的公开名）。
    pub logical_name: String,
    /// 语言侧冻结的源码声明名；旧 manifest 缺少该字段时为空串。
    pub source_name: String,
    /// 物理产物（相对输出目录的文件名）。
    pub physical_artifact: String,
    /// 目标 ABI 合同标签（`node-api` / `cpython` / `c-abi` / `wasm` 等）；旧 manifest 缺少该字段时为空串。
    pub abi: String,
    /// 是否携带已冻结的载体签名；`false` 表示该 lane 尚未提供签名事实，
    /// 此时 `parameters`/`returns` 无意义，消费侧必须在编组前拒绝。
    pub signature_available: bool,
    /// 形参宿主载体标签（`i64` / `i64[]` / `utf8`，按形参顺序）；仅当
    /// `signature_available` 为真时有意义，空列表表示已冻结的零形参。
    pub parameters: Vec<String>,
    /// 形参声明名（按形参顺序，与 `parameters` 等长）；消费侧按名绑定用例字段，
    /// 禁止依赖 JSON 对象键序。
    pub parameter_names: Vec<String>,
    /// 返回宿主载体标签（`i64` / `bool` / `utf8` / `i64[]` / `unit`）；仅当
    /// `signature_available` 为真时有意义。
    pub returns: String,
    /// 依赖模块名才能导入的宿主的冻结模块名（当前仅 `cpython`），与产物文件名
    /// 前缀和 `PyInit_` 入口同值；空串表示该 ABI 不依赖模块名。
    pub module_name: String,
}

/// 产物新鲜度检查结果。
#[napi(object)]
pub struct LegionArtifactFreshness {
    /// 是否可信复用；只有 `level == "fully-verified"` 才为 `true`。
    pub fresh: bool,
    /// 失败原因。
    pub reason: Option<String>,
    /// 权威校验级别：`fully-verified` / `artifact-self-consistent` / `stale`。
    pub level: String,
}

/// `legion test` 结构化结果。
#[napi(object)]
pub struct LegionTestOutcome {
    /// 是否全部通过。
    pub ok: bool,
    /// 失败说明。
    pub error: Option<String>,
    /// 通过数。
    pub passed: u32,
    /// 失败数。
    pub failed: u32,
    /// 跳过数。
    pub skipped: u32,
}

/// 读取 `run-contracts.txt` 摘要。
#[napi]
pub fn legion_read_execution_manifest(output_dir: String) -> Option<LegionExecutionManifestView> {
    let manifest = package_manager_legion::execution::read_manifest(&PathBuf::from(output_dir))?;
    Some(LegionExecutionManifestView {
        schema_version: manifest.schema_version,
        target: manifest.target,
        artifact_kind: manifest.artifact_kind,
        library_exports: manifest
            .library_exports
            .into_iter()
            .map(|entry| LegionLibraryExport {
                logical_name: entry.logical_name,
                source_name: entry.source_name,
                physical_artifact: entry.physical_artifact,
                abi: entry.abi,
                signature_available: entry.signature_available,
                parameters: entry.parameters,
                parameter_names: entry.parameter_names,
                returns: entry.returns,
                module_name: entry.module_name,
            })
            .collect(),
        semantic_closure_hash: manifest.semantic_closure_hash,
        canonical_surface_hash: manifest.canonical_surface_hash,
        host_provider_binding_hash: manifest.host_provider_binding_hash,
        primary_physical_entry: manifest.primary_physical_entry,
        primary_logical_entry: manifest.primary_logical_entry,
        compiler_build_identity: manifest.compiler_build_identity,
    })
}

/// 本 addon 内嵌的编译器构建身份。
#[napi]
pub fn legion_compiler_build_identity() -> String {
    package_manager_legion::execution::compiler_build_identity()
}

/// 本 addon 的完整 toolchain fingerprint，供消费者交叉核对。
#[napi]
pub fn legion_toolchain_fingerprint() -> String {
    package_manager_legion::execution::toolchain_fingerprint()
}

/// 判断输出目录中的 execution manifest 是否可信复用。
///
/// 只有 `fully-verified` 才放行；缺字段、摘要不符、产物消失一律 `fresh:false`。
/// `project_dir` 提供时重算当前 workspace 输入摘要，达到 `fully-verified`；
/// 不提供时最高只能达到 `artifact-self-consistent`。
#[napi]
pub fn legion_check_artifact_fresh(
    output_dir: String, expected_target: String, project_dir: Option<String>, win64_node_delivery: Option<LegionWin64NodeDelivery>,
) -> LegionArtifactFreshness {
    let output_dir = PathBuf::from(output_dir);
    let project_dir = project_dir.as_deref().map(std::path::Path::new);
    let freshness = match win64_node_delivery.map(LegionWin64NodeDelivery::verify).transpose() {
        Ok(Some(delivery)) => delivery.check_artifact_fresh(&output_dir, &expected_target, project_dir),
        Ok(None) => package_manager_legion::execution::check_artifact_fresh(&output_dir, &expected_target, project_dir),
        Err(reason) => return LegionArtifactFreshness { fresh: false, reason: Some(reason), level: "stale".into() },
    };
    LegionArtifactFreshness { fresh: freshness.fresh, reason: freshness.reason, level: freshness.level }
}

/// 运行 `legion test`（结构化；不经 argv，直接消费 Legion 逐用例真实结果）。
///
/// 旧链路转发 Asgard `test_project`，其在测试结束后强制查找 HTML 报告包
/// `projects/legion.report`（独立工作区缺失即整体失败），且把退出码硬编码为
/// `passed: 1/0`。这里直接调用 Legion `test_project_at`，保留真实通过/失败/跳过
/// 计数与逐用例错误详情；默认目标 `wasm-node`（产物由独立 Node 进程实际执行）。
#[napi]
pub fn legion_test(project_dir: String, target: Option<String>) -> LegionTestOutcome {
    let target_label = target.filter(|value| !value.trim().is_empty()).unwrap_or_else(|| "wasm-node".into());
    let project_path = PathBuf::from(project_dir);
    let project_name = project_path.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
    let failed_outcome = |message: String| LegionTestOutcome { ok: false, error: Some(message), passed: 0, failed: 1, skipped: 0 };

    let worker = std::thread::Builder::new().name("legion-test".into()).stack_size(64 * 1024 * 1024).spawn(move || {
        let selector = package_manager_legion::legion::api::test::LegionTestSelector {
            targets: Some(vec![target_label]),
            filter: None,
            runner_overrides: Vec::new(),
            verbose: false,
        };
        package_manager_legion::legion::api::test::test_project_at(&project_path, &project_name, &selector)
    });

    let handle = match worker {
        Ok(handle) => handle,
        Err(error) => return failed_outcome(format!("failed to spawn legion test thread: {error}")),
    };
    match handle.join() {
        Ok(Ok(report)) => {
            let mut failures = Vec::new();
            for group in &report.targets {
                for case in &group.cases {
                    if case.status != "pass" && case.status != "skip" {
                        let detail = case.error.clone().unwrap_or_else(|| "no error detail".to_string());
                        failures.push(format!("{} [{}] {}: {}", group.target, case.status, case.name, detail));
                    }
                }
            }
            let ok = report.total_failed == 0;
            LegionTestOutcome {
                ok,
                error: if ok {
                    None
                } else if failures.is_empty() {
                    Some("legion test reported failures".into())
                } else {
                    Some(failures.join("\n"))
                },
                passed: report.total_passed.min(u32::MAX as usize) as u32,
                failed: report.total_failed.min(u32::MAX as usize) as u32,
                skipped: report.total_skipped.min(u32::MAX as usize) as u32,
            }
        }
        Ok(Err(error)) => failed_outcome(error.to_string()),
        Err(_) => failed_outcome("legion test worker thread panicked".into()),
    }
}

/// Legion 内嵌 OVM：列出 `.odin` 导出。
#[napi]
pub fn legion_list_ovm_exports(module: String) -> Result<Vec<String>> {
    package_manager_legion::ovm::list_exports(std::path::Path::new(&module)).map_err(Error::from_reason)
}

/// Legion 内嵌 OVM：调用导出并返回 JSON（`args_json` 为 JSON 数组）。
#[napi]
pub fn legion_invoke_ovm_export(module: String, entry: String, args_json: String) -> Result<String> {
    package_manager_legion::ovm::invoke_export(std::path::Path::new(&module), &entry, &args_json).map_err(Error::from_reason)
}
