use axum::{
    extract::{DefaultBodyLimit, State as AxumState},
    http::{header, HeaderMap, HeaderName, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::post,
    Router,
};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs::OpenOptions,
    io::Write,
    net::TcpListener as StdTcpListener,
    path::PathBuf,
    sync::{Arc, Mutex},
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, State};
use tokio::sync::oneshot;
use uuid::Uuid;

const MAX_MCP_BODY_BYTES: usize = 2 * 1024 * 1024;
const MAX_MCP_TOOLS: usize = 256;
const MAX_MCP_RESOURCES: usize = 64;
const MCP_CALL_TIMEOUT: Duration = Duration::from_secs(180);
const DEFAULT_MCP_PROTOCOL_VERSION: &str = "2025-11-25";

#[derive(Default, Clone)]
pub struct AgentBridgeState(Arc<Mutex<BridgeInner>>);

#[derive(Default)]
struct BridgeInner {
    endpoint: Option<String>,
    token: Option<String>,
    session_id: String,
    tools: Vec<Value>,
    scopes: HashMap<String, Arc<CliScope>>,
    resources: Vec<Value>,
    pending: HashMap<String, oneshot::Sender<BridgeResolution>>,
    pending_resources: HashMap<String, oneshot::Sender<BridgeResolution>>,
    total_calls: u64,
    last_tool_name: Option<String>,
    last_call_at_ms: Option<u64>,
    last_client_info: Option<String>,
    last_protocol_version: Option<String>,
}

struct CliScope {
    run_id: String,
    tools: Vec<Value>,
}

// A CLI invocation owns one immutable catalog. Dropping its session revokes
// its temporary credential even on cancellation or early process failure.
struct CliScopeGuard {
    bridge: AgentBridgeState,
    token: String,
}

impl Drop for CliScopeGuard {
    fn drop(&mut self) {
        if let Ok(mut inner) = self.bridge.0.lock() {
            inner.scopes.remove(&self.token);
        }
    }
}

#[derive(Clone)]
struct HttpContext {
    app: Option<AppHandle>,
    bridge: AgentBridgeState,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CliToolRequest {
    run_id: Option<String>,
    request_id: String,
    name: String,
    arguments: Value,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CliResourceRequest {
    run_id: Option<String>,
    request_id: String,
    uri: String,
}

pub struct BridgeResolution {
    pub result: Value,
    pub error: Option<String>,
}

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn default_mcp_resources() -> Vec<Value> {
    vec![
        json!({
            "uri": "seamind://workspace/state",
            "name": "Seamind 工作区实时状态",
            "description": "当前主/副分屏工作区、打开的知识库文档、思维导图、电子书、IDE 工程目录、知识发布项目与任务计数。",
            "mimeType": "application/json"
        }),
        json!({
            "uri": "seamind://knowledge/current",
            "name": "当前打开的知识库文档",
            "description": "知识库当前焦点 Markdown 文档的标题、路径、章节大纲与正文。",
            "mimeType": "text/markdown"
        }),
        json!({
            "uri": "seamind://mindmap/current",
            "name": "当前打开的思维导图",
            "description": "思维导图工作区当前文档的 revision、节点树与 Markdown 原文。",
            "mimeType": "text/markdown"
        }),
        json!({
            "uri": "seamind://logic-chains/index",
            "name": "文档逻辑导图索引",
            "description": "当前知识库全部逻辑传导链的名称、节点数、连线数与激活状态。",
            "mimeType": "application/json"
        }),
        json!({
            "uri": "seamind://publish/projects",
            "name": "知识发布项目清单",
            "description": "所有独立开源知识仓库项目、绑定远端仓库、目录树与待推送条目。",
            "mimeType": "application/json"
        }),
        json!({
            "uri": "seamind://tasks/overview",
            "name": "任务中心与学习计划概览",
            "description": "当前未完成任务、优先级、截止日期与学习计划清单。",
            "mimeType": "application/json"
        }),
        json!({
            "uri": "seamind://ide/state",
            "name": "代码编辑器与测试记录状态",
            "description": "当前 IDE 工程路径、最近工程列表以及 C++/Python/Rust/Java/R 运行计时与测试记录。",
            "mimeType": "application/json"
        }),
        json!({
            "uri": "seamind://engineering/current",
            "name": "工程思维工坊实时方案与画布",
            "description": "当前项目的工程思维工坊活动方案：需求目标、约束画像、技术选型决策、画布节点、四向锚点连线、白板分组框与静态架构健康检查。",
            "mimeType": "application/json"
        }),
        json!({
            "uri": "seamind://cs408/catalog",
            "name": "408 动手实验室目录与状态",
            "description": "408 计算机学科全套动手实验室（组成原理 CO / 计算机网络 CN / 操作系统 OS / 数据结构 DS 共 10 个交互实验台）清单与当前活动状态。",
            "mimeType": "application/json"
        }),
    ]
}

fn builtin_mcp_prompts() -> Vec<Value> {
    vec![
        json!({
            "name": "knowledge_enrich",
            "description": "读取当前打开的知识库文档，按原风格补全原理推导、代码示例与要点总结，并通过确认弹窗安全写入。",
            "arguments": [
                {
                    "name": "focus",
                    "description": "可选：重点补全的主题、章节或问题",
                    "required": false
                }
            ]
        }),
        json!({
            "name": "knowledge_patch_section",
            "description": "先读取当前知识库文档大纲（knowledge_get_document_outline），再使用 knowledge_propose_section_patch 精准修订单个章节，不覆盖全文。",
            "arguments": [
                {
                    "name": "heading",
                    "description": "目标章节标题关键词",
                    "required": true
                },
                {
                    "name": "goal",
                    "description": "期望补充或修订的内容说明",
                    "required": true
                }
            ]
        }),
        json!({
            "name": "logic_chain_synthesize",
            "description": "检索知识库相关笔记，并提议构建或扩展一张带推导关系的文档逻辑导图（logic_chain_propose_update）。",
            "arguments": [
                {
                    "name": "topic",
                    "description": "知识主线主题（如：线性代数从矩阵对角化到SVD）",
                    "required": true
                }
            ]
        }),
        json!({
            "name": "mindmap_deep_drilldown",
            "description": "读取当前思维导图并针对指定节点做学术原理 + 工程实践双螺旋下探，提交待确认分支提案。",
            "arguments": [
                {
                    "name": "node",
                    "description": "要下探的节点标题或关键词",
                    "required": true
                }
            ]
        }),
        json!({
            "name": "datalab_eda_report",
            "description": "检查 Data Lab 已挂载的数据源与实验本，执行 SQL/Python 探索分析并把分析格写入实验本。",
            "arguments": [
                {
                    "name": "question",
                    "description": "分析目标或核心问题",
                    "required": false
                }
            ]
        }),
        json!({
            "name": "publish_repo_curate",
            "description": "检查当前开源知识发布项目的目录结构与待同步清单，协助归类、排序或起草 README/说明文档。",
            "arguments": [
                {
                    "name": "project",
                    "description": "可选：发布项目名称",
                    "required": false
                }
            ]
        }),
        json!({
            "name": "engineering_design_architecture",
            "description": "读取当前工程方案并直接在工程思维工坊画布中绘制带分层分组、图标与四向连线的系统架构图。",
            "arguments": [
                {
                    "name": "topic",
                    "description": "目标系统或架构主题（如：高可用负载均衡架构、电商交易核心链路）",
                    "required": true
                },
                {
                    "name": "mode",
                    "description": "可选：merge（增量追加）或 replace（重置重绘），默认 merge",
                    "required": false
                }
            ]
        }),
        json!({
            "name": "engineering_script_blueprint",
            "description": "在工程画布中拆解指定语言的细粒度脚本流程（数据类型→运算符→分支循环→函数→结构体/类）并关联工坊真实模板。",
            "arguments": [
                {
                    "name": "language",
                    "description": "目标语言（python / typescript / javascript / java / c / cpp / rust / sql / r）",
                    "required": true
                },
                {
                    "name": "goal",
                    "description": "脚本要完成的具体任务目标",
                    "required": true
                }
            ]
        }),
    ]
}

fn render_mcp_prompt(name: &str, args: &Value) -> Result<Value, String> {
    let arg_str = |key: &str| -> String {
        args.get(key)
            .and_then(Value::as_str)
            .map(str::trim)
            .unwrap_or_default()
            .to_string()
    };
    let (description, prompt_text) = match name {
        "knowledge_enrich" => {
            let focus = arg_str("focus");
            let extra = if focus.is_empty() {
                "重点补全核心概念、常见陷阱与可运行示例。".to_string()
            } else {
                format!("重点围绕「{focus}」展开。")
            };
            (
                "补全并打磨当前知识库文档",
                format!(
                    "请先调用 `seamind_get_workspace_state` 与 `knowledge_get_current_document` 读取当前打开的知识库文档。{extra} 若文档较长，请先用 `knowledge_get_document_outline` 定位章节，再优先使用 `knowledge_propose_section_patch` 或 `knowledge_propose_document_edit` 提交预览供我确认。"
                ),
            )
        }
        "knowledge_patch_section" => {
            let heading = arg_str("heading");
            let goal = arg_str("goal");
            (
                "按章节精准修订知识库文档",
                format!(
                    "请先调用 `knowledge_get_document_outline` 确认当前文档包含章节「{heading}」及其行号范围，再调用 `knowledge_get_current_document` 读取对应片段，最后仅使用 `knowledge_propose_section_patch` 精准修订该章节（目标：{goal}），切勿整篇重写无关段落。"
                ),
            )
        }
        "logic_chain_synthesize" => {
            let topic = arg_str("topic");
            (
                "梳理并构建文档逻辑导图",
                format!(
                    "请先调用 `library_search` / `library_list_documents` 找出与「{topic}」相关的本地笔记，并调用 `logic_chain_list` 查看现有传导链，然后调用 `logic_chain_propose_update` 提交包含前置/推导连线的逻辑导图提案供我确认。"
                ),
            )
        }
        "mindmap_deep_drilldown" => {
            let node = arg_str("node");
            (
                "对思维导图节点执行深度下探",
                format!(
                    "请先调用 `mindmap_get_current` 获取最新 revision 与节点 ID，定位「{node}」，然后调用 `mindmap_propose_node_branch`（analysisMode=\"drilldown\"）从定义、推导、工程实践与反例展开结构化分支供我确认。"
                ),
            )
        }
        "datalab_eda_report" => {
            let question = arg_str("question");
            let extra = if question.is_empty() {
                "请做完整的数据质量检查、核心分布统计与异常发现。".to_string()
            } else {
                format!("分析目标：{question}")
            };
            (
                "Data Lab 数据探索与实验本记录",
                format!(
                    "请先调用 `datalab_list_sources` 和 `datalab_read_notebook` 了解当前数据源与实验本，使用 `datalab_inspect_file` / `datalab_query_sql` / `code_run_python` 验证数据结论，并将关键分析代码格通过 `datalab_push_cell` 或 `datalab_update_cell` 沉淀到实验本。{extra}"
                ),
            )
        }
        "publish_repo_curate" => {
            let project = arg_str("project");
            let extra = if project.is_empty() {
                "优先查看当前激活的开源发布项目。".to_string()
            } else {
                format!("目标项目：{project}。")
            };
            (
                "整理开源知识发布项目与清单",
                format!(
                    "请调用 `publish_list_projects` 与 `publish_get_project` 检查目录树、文件顺序和待同步项。{extra} 若需新建目录、添加文件或调整顺序，请使用 `publish_propose_manifest_update` 提交预览供我确认。"
                ),
            )
        }
        "engineering_design_architecture" => {
            let topic = arg_str("topic");
            let mode = arg_str("mode");
            let mode_val = if mode.eq_ignore_ascii_case("replace") {
                "replace"
            } else {
                "merge"
            };
            (
                "在工程思维工坊直接绘制系统架构蓝图",
                format!(
                    "请先调用 `engineering_get_plan` 了解当前工程方案与已有画布节点，再围绕「{topic}」直接调用 `engineering_apply_blueprint`（mode=\"{mode_val}\"、autoLayout=true、openCanvas=\"full\"）在画布上一次性绘制分层节点、合理语义图标、四向连线与白板分组框，并顺手写入关键技术选型决策；完成后调用 `engineering_analyze_architecture` 确认无循环依赖和孤立节点，并用中文简述核心假设与可继续演进方向。"
                ),
            )
        }
        "engineering_script_blueprint" => {
            let language = arg_str("language");
            let goal = arg_str("goal");
            (
                "拆解细粒度多语言脚本逻辑流",
                format!(
                    "请先调用 `engineering_query_knowledge`（mode=\"templates\", language=\"{language}\"）查阅真实可用模板 ID，然后围绕「{goal}」调用 `engineering_apply_blueprint` 在工程画布上按「数据类型 → 运算符/管道 → 条件分支与循环 → 函数 → 结构体/类」拆解脚本节点（设置对应语言 group 与构造图标 datatype/operator/branch/loop/func/struct 并挂接真实 template ID），最后总结核心实现思路。"
                ),
            )
        }
        _ => return Err(format!("未找到名为「{name}」的 Seamind Prompt 模板。")),
    };

    Ok(json!({
        "description": description,
        "messages": [
            {
                "role": "user",
                "content": {
                    "type": "text",
                    "text": prompt_text
                }
            }
        ]
    }))
}

impl AgentBridgeState {
    pub fn start(&self, app: AppHandle) -> Result<(), String> {
        let listener = StdTcpListener::bind(("127.0.0.1", 0))
            .map_err(|_| "无法启动 Seamind 本地 MCP 服务。".to_string())?;
        listener
            .set_nonblocking(true)
            .map_err(|_| "无法配置 Seamind 本地 MCP 服务。".to_string())?;
        let address = listener
            .local_addr()
            .map_err(|_| "无法读取 Seamind 本地 MCP 服务地址。".to_string())?;
        let endpoint = format!("http://{address}/mcp");
        let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
        let session_id = format!("seamind-{}", Uuid::new_v4().simple());
        {
            let mut inner = self
                .0
                .lock()
                .map_err(|_| "Seamind MCP 状态不可用。".to_string())?;
            inner.endpoint = Some(endpoint);
            inner.token = Some(token);
            inner.session_id = session_id;
            if inner.resources.is_empty() {
                inner.resources = default_mcp_resources();
            }
        }

        let context = HttpContext {
            app: Some(app),
            bridge: self.clone(),
        };
        thread::Builder::new()
            .name("seamind-mcp-http".to_string())
            .spawn(move || {
                let runtime = match tokio::runtime::Builder::new_current_thread()
                    .enable_all()
                    .build()
                {
                    Ok(runtime) => runtime,
                    Err(error) => {
                        eprintln!("Seamind MCP runtime could not start: {error}");
                        return;
                    }
                };
                runtime.block_on(async move {
                    let listener = match tokio::net::TcpListener::from_std(listener) {
                        Ok(listener) => listener,
                        Err(error) => {
                            eprintln!("Seamind MCP listener could not start: {error}");
                            return;
                        }
                    };
                    let router = build_mcp_router(context);
                    if let Err(error) = axum::serve(listener, router).await {
                        eprintln!("Seamind MCP server stopped: {error}");
                    }
                });
            })
            .map_err(|_| "无法启动 Seamind MCP 服务线程。".to_string())?;
        Ok(())
    }

    fn validate_tools(tools: &[Value]) -> Result<(), String> {
        if tools.len() > MAX_MCP_TOOLS {
            return Err(format!(
                "MCP 工具数量 ({}) 超过上限 ({MAX_MCP_TOOLS})。",
                tools.len()
            ));
        }
        let encoded = serde_json::to_vec(&tools).map_err(|_| "MCP 工具定义无效。".to_string())?;
        if encoded.len() > MAX_MCP_BODY_BYTES {
            return Err("MCP 工具定义超过大小上限。".to_string());
        }
        Ok(())
    }

    pub fn set_tools(&self, tools: Vec<Value>) -> Result<(), String> {
        Self::validate_tools(&tools)?;
        self.0
            .lock()
            .map_err(|_| "Seamind MCP 状态不可用。".to_string())?
            .tools = tools;
        Ok(())
    }

    pub fn set_resources(&self, resources: Vec<Value>) -> Result<(), String> {
        if resources.len() > MAX_MCP_RESOURCES {
            return Err("MCP 资源数量超过上限。".to_string());
        }
        self.0
            .lock()
            .map_err(|_| "Seamind MCP 状态不可用。".to_string())?
            .resources = if resources.is_empty() {
            default_mcp_resources()
        } else {
            resources
        };
        Ok(())
    }

    fn tools(&self) -> Result<Vec<Value>, String> {
        Ok(self
            .0
            .lock()
            .map_err(|_| "Seamind MCP 状态不可用。".to_string())?
            .tools
            .clone())
    }

    fn resources(&self) -> Result<Vec<Value>, String> {
        let inner = self
            .0
            .lock()
            .map_err(|_| "Seamind MCP 状态不可用。".to_string())?;
        if inner.resources.is_empty() {
            Ok(default_mcp_resources())
        } else {
            Ok(inner.resources.clone())
        }
    }

    fn credentials(&self) -> Result<(String, String, String), String> {
        let inner = self
            .0
            .lock()
            .map_err(|_| "Seamind MCP 状态不可用。".to_string())?;
        let session_id = if inner.session_id.is_empty() {
            "seamind-session".to_string()
        } else {
            inner.session_id.clone()
        };
        Ok((
            inner
                .endpoint
                .clone()
                .ok_or_else(|| "Seamind MCP 服务尚未就绪。".to_string())?,
            inner
                .token
                .clone()
                .ok_or_else(|| "Seamind MCP 服务尚未就绪。".to_string())?,
            session_id,
        ))
    }

    fn record_client_init(&self, client_info: Option<String>, protocol_version: String) {
        if let Ok(mut inner) = self.0.lock() {
            if client_info.is_some() {
                inner.last_client_info = client_info;
            }
            inner.last_protocol_version = Some(protocol_version);
        }
    }

    fn record_tool_call(&self, name: &str) {
        if let Ok(mut inner) = self.0.lock() {
            inner.total_calls = inner.total_calls.saturating_add(1);
            inner.last_tool_name = Some(name.to_string());
            inner.last_call_at_ms = Some(now_epoch_ms());
        }
    }

    fn insert_pending(
        &self,
        id: String,
        sender: oneshot::Sender<BridgeResolution>,
    ) -> Result<(), String> {
        self.0
            .lock()
            .map_err(|_| "Seamind MCP 状态不可用。".to_string())?
            .pending
            .insert(id, sender);
        Ok(())
    }

    fn remove_pending(&self, id: &str) {
        if let Ok(mut inner) = self.0.lock() {
            inner.pending.remove(id);
        }
    }

    fn insert_pending_resource(
        &self,
        id: String,
        sender: oneshot::Sender<BridgeResolution>,
    ) -> Result<(), String> {
        self.0
            .lock()
            .map_err(|_| "Seamind MCP 状态不可用。".to_string())?
            .pending_resources
            .insert(id, sender);
        Ok(())
    }

    fn remove_pending_resource(&self, id: &str) {
        if let Ok(mut inner) = self.0.lock() {
            inner.pending_resources.remove(id);
        }
    }

    pub fn create_cli_session(&self, initial_cwd: Option<&str>) -> Result<CliMcpSession, String> {
        self.create_scoped_cli_session(initial_cwd, None)
    }

    pub fn create_scoped_cli_session(
        &self,
        initial_cwd: Option<&str>,
        scope: Option<(String, Vec<Value>)>,
    ) -> Result<CliMcpSession, String> {
        let (endpoint, mut token, _) = self.credentials()?;
        let guard = if let Some((run_id, tools)) = scope {
            Self::validate_tools(&tools)?;
            token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
            self.0
                .lock()
                .map_err(|_| "Seamind MCP 状态不可用。".to_string())?
                .scopes
                .insert(token.clone(), Arc::new(CliScope { run_id, tools }));
            Some(CliScopeGuard {
                bridge: self.clone(),
                token: token.clone(),
            })
        } else {
            None
        };
        let session_uuid = Uuid::new_v4();
        let path = std::env::temp_dir().join(format!("seamind-mcp-{session_uuid}.json"));
        let config = json!({
            "mcpServers": {
                "seamind": {
                    "type": "http",
                    "url": &endpoint,
                    "headers": { "Authorization": format!("Bearer {token}") }
                }
            }
        });
        let bytes =
            serde_json::to_vec_pretty(&config).map_err(|_| "无法生成 CLI MCP 配置。".to_string())?;
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .map_err(|_| "无法创建 CLI MCP 临时配置。".to_string())?;
        if file.write_all(&bytes).is_err() {
            let _ = std::fs::remove_file(&path);
            return Err("无法写入 CLI MCP 临时配置。".to_string());
        }

        let agy_workspace_dir = std::env::temp_dir().join(format!("seamind-agy-{session_uuid}"));
        let agy_settings_path =
            match write_agy_plugin_bundle(&agy_workspace_dir, &endpoint, &token, initial_cwd) {
                Ok(settings_path) => settings_path,
                Err(error) => {
                    let _ = std::fs::remove_file(&path);
                    let _ = std::fs::remove_dir_all(&agy_workspace_dir);
                    return Err(error);
                }
            };

        Ok(CliMcpSession {
            _scope: guard,
            endpoint,
            token,
            config_path: path,
            agy_workspace_dir,
            agy_settings_path,
        })
    }
}

pub struct CliMcpSession {
    _scope: Option<CliScopeGuard>,
    pub endpoint: String,
    pub token: String,
    pub config_path: PathBuf,
    pub agy_workspace_dir: PathBuf,
    pub agy_settings_path: PathBuf,
}

fn write_agy_plugin_bundle(
    root: &PathBuf,
    endpoint: &str,
    token: &str,
    initial_cwd: Option<&str>,
) -> Result<PathBuf, String> {
    let plugin_dir = root.join(".agents").join("plugins").join("seamind");
    let rules_dir = plugin_dir.join("rules");
    std::fs::create_dir_all(&rules_dir).map_err(|_| "无法创建 AGY 临时插件目录。".to_string())?;

    let manifest = json!({
        "name": "seamind",
        "displayName": "Seamind Bridge",
        "description": "Seamind unified MCP bridge: workspace state, Engineering Studio Canvas & Architecture Blueprints, Knowledge Base docs & section patching, Document Logic Chains, Mindmaps, Publish Repos, IDE & Test telemetry, Tasks, Literature, Exams, EPUB Reader, Data Lab, Math Studio, Process Swarm, and Video Learning Paths."
    });
    let manifest_bytes =
        serde_json::to_vec_pretty(&manifest).map_err(|_| "无法编码 AGY 插件清单。".to_string())?;
    std::fs::write(plugin_dir.join("plugin.json"), manifest_bytes)
        .map_err(|_| "无法写入 AGY 插件清单。".to_string())?;

    // IMPORTANT: Keep MCP config ONLY inside `.agents/plugins/seamind/mcp_config.json`
    // (never also write `.agents/mcp_config.json`), otherwise Antigravity CLI mounts
    // two duplicate `seamind` MCP connections and doubles every tool in context.
    let mcp_config = json!({
        "mcpServers": {
            "seamind": {
                "url": endpoint,
                "headers": {
                    "Authorization": format!("Bearer {token}")
                }
            }
        }
    });
    let mcp_bytes = serde_json::to_vec_pretty(&mcp_config)
        .map_err(|_| "无法编码 AGY MCP 配置。".to_string())?;
    std::fs::write(plugin_dir.join("mcp_config.json"), &mcp_bytes)
        .map_err(|_| "无法写入 AGY MCP 配置。".to_string())?;

    // Per-session AGY settings trusting the ephemeral plugin bundle + current working dir
    // and pre-allowing `seamind` MCP tools while keeping interactive slash commands intact.
    let mut trusted: Vec<String> = vec![root.to_string_lossy().to_string()];
    if let Some(cwd) = initial_cwd.map(str::trim).filter(|s| !s.is_empty()) {
        let clean = cwd.trim_start_matches("\\\\?\\").to_string();
        if !trusted.iter().any(|p| p.eq_ignore_ascii_case(&clean)) {
            trusted.push(clean);
        }
    }
    let settings_path = root.join("seamind-agy-settings.json");
    let settings_json = json!({
        "trustedWorkspaces": trusted,
        "permissions": {
            "allow": ["mcp(seamind_seamind/*)", "mcp(seamind/*)"]
        }
    });
    let settings_bytes = serde_json::to_vec_pretty(&settings_json)
        .map_err(|_| "无法编码 AGY 会话信任配置。".to_string())?;
    std::fs::write(&settings_path, settings_bytes)
        .map_err(|_| "无法写入 AGY 会话信任配置。".to_string())?;

    // Also write `.gemini/settings.json` so Google Gemini CLI auto-connects to Seamind HTTP MCP
    let gemini_dir = root.join(".gemini");
    if std::fs::create_dir_all(&gemini_dir).is_ok() {
        let gemini_settings = json!({
            "mcpServers": {
                "seamind": {
                    "httpUrl": endpoint,
                    "headers": {
                        "Authorization": format!("Bearer {token}")
                    },
                    "trust": true
                }
            }
        });
        if let Ok(gbytes) = serde_json::to_vec_pretty(&gemini_settings) {
            let _ = std::fs::write(gemini_dir.join("settings.json"), gbytes);
        }
    }

    // Learning-path sizes match LEARNING_PATH_BUDGET in apps/desktop/src/agent/learning-path-budget.ts.
    let rules_md = "# Seamind 桌面端 MCP 工具调用规范\n\n\
当前终端/会话运行在 Seamind 桌面应用内，已通过 Streamable HTTP 挂载 `seamind` MCP 服务（支持 `tools`、`resources`、`prompts`）。只调用 `tools/list` 里实际存在的工具。\n\n\
## 0. 先感知现场（低开销优先）\n\
- 不确定用户当前在 Seamind 里看什么时，先调用 `seamind_get_workspace_state`（或读取资源 `seamind://workspace/state`），一次获取主/副分屏、当前知识库文档、思维导图、电子书、IDE 工程、知识发布项目与任务概览。\n\n\
## 1. 知识库与 Markdown 文档（按颗粒度读写）\n\
- **浏览结构**：用 `library_list_categories` 查看全部目录树与计数，用 `library_list_documents` 按分类/类型分页列举文档，用 `library_search` 按关键词搜索。\n\
- **精准读取**：先用 `knowledge_get_document_outline` 查看当前文档的标题大纲与行号范围；再按需用 `knowledge_get_current_document` 或 `library_read_document`（支持 `offset` 分段）读取正文。\n\
- **精准修改（需用户确认）**：\n\
  - 只改某个章节或插入小节时，**优先调用 `knowledge_propose_section_patch`**（`replace_section` / `insert_after_heading` / `insert_before_heading` / `replace_lines`），避免覆写整篇长文档。\n\
  - 整篇追加、替换或保留图片新建译文副本时，调用 `knowledge_propose_document_edit`。\n\
  - 在指定目录新建一篇全新笔记时，调用 `knowledge_propose_create_document`。\n\n\
## 2. 文档逻辑导图（非反链推导链）\n\
- 使用 `logic_chain_list` 与 `logic_chain_get` 读取现有逻辑传导链与节点拓扑；使用 `logic_chain_propose_update` 提议新建传导链、加入文档节点/结论卡、连接推导边或自动排版（弹窗确认后生效）。\n\n\
## 3. 开源知识发布与代码编辑器工作区\n\
- 使用 `publish_list_projects` 与 `publish_get_project` 查看各独立开源仓库的目录树、文件顺序与待同步状态；使用 `publish_propose_manifest_update` 提议新建分类/子文件夹、添加自建/知识库文档或移动排序（确认后生效）。\n\
- 使用 `ide_get_workspace_state` 与 `ide_get_test_records` 获取 IDE 当前工程路径、最近项目与 C++/Python/Rust/Java/R 计时与静态/动态测试记录。\n\n\
## 4. 任务中心、论文与试卷\n\
- 使用 `tasks_list` 与 `tasks_propose_update` 查看或提议新建/更新任务与完成状态。\n\
- 使用 `literature_list_papers` + `literature_get_paper` 检索并阅读论文详情与个人批注；使用 `exam_list_papers` + `exam_get_paper` 分析电子书试卷与错题。\n\n\
## 5. 思维导图\n\
- 修改导图前必先调用 `mindmap_get_current` 获取 `revision` 与节点 `nodeId`，再用 `mindmap_propose_node_edit`、`mindmap_propose_node_branch` 或 `mindmap_propose_code_block` 提交待确认预览；可用 `mindmap_run_code_block` 试跑验证代码。\n\n\
## 6. 数据分析实验室（SQL / CSV / Parquet / Anaconda Python / R / 实验本）\n\
- 先调用 `datalab_list_sources` 与 `datalab_read_notebook` 获取数据源和实时单元格；使用 `datalab_inspect_file` / `datalab_query_sql` / `code_run_python` / `datalab_run_r` 分析验证，并用 `datalab_update_cell` / `datalab_push_cell` / `datalab_run_cell` / `datalab_delete_cell` 维护实验本。\n\n\
## 7. 播放器学习路径与收藏分类\n\
- 生成学习路径时：总预算最多 10 轮模型推理、12 次工具调用；分 4–6 次调用 `player_search_youtube`（每次 `limit: 12`）检索真实课程与工程剖析，严禁编造视频 ID；先提交 4–6 个阶段与 16–28 个节点给 `learning_path_propose` 等待确认。整理收藏分类用 `favorites_get_board` + `favorites_propose_categorization`。\n\n\
## 8. 电子书阅读、实时进程星图与终端协同\n\
- 电子书：用 `epub_get_current_chapter`、`knowledge_query_book_galaxy`、`knowledge_get_book_note` 读取；写笔记/脚注/跳章通过 `epub_propose_footnote`、`knowledge_update_book_note`、`knowledge_append_excerpt`、`knowledge_sync_reader_chapter` 提交确认。\n\
- 进程星图：使用只读的 `process_swarm_snapshot` 与 `process_swarm_inspect` 诊断本机进程、端口、IPC 与外连。\n\
- 终端窗格：用 `terminal_read_pane` 读取窗格输出，用 `terminal_send_command` 提交待确认命令。\n\n\
## 9. 工程思维工坊（Engineering Studio）实时画布与架构控制\n\
- **先感知方案**：调用 `engineering_get_plan`（或读取资源 `seamind://engineering/current`）获取当前项目的方案需求、技术决策、画布节点、四向连线、白板分组框与架构健康状态；用 `engineering_query_knowledge` 检索 12 类工程知识、23 语言对比、9 语言细粒度模板（含 R）和画布图标清单。\n\
- **直接画图与蓝图落地**：当用户要求设计系统架构图（如负载均衡、微服务、数据管道）或细粒度脚本流程图时，**直接调用 `engineering_apply_blueprint`** 批量落盘节点、四向连线、白板分组框与技术决策，并自动分层排版和展开画布（全程 1 步 `Ctrl+Z` 可撤销）。\n\
- **精细操控与诊断**：局部增删改用 `engineering_mutate_nodes` / `engineering_mutate_edges` / `engineering_mutate_groups` / `engineering_manage_plan` / `engineering_layout_canvas`；拓扑体检用 `engineering_analyze_architecture`。\n\
- **安全读写工程源码**：先用 `engineering_read_project_file` 读取项目安全源码，再调用 `engineering_propose_code_changes` 提交逐文件 Diff 提案供用户确认（严禁绕过确认队列直接声称已修改磁盘源码）。\n\n\
## 10. 408 计算机学科动手实验室（CO / CN / OS / DS）\n\
- 使用 `cs408_open_lab`（或读取 `seamind://cs408/catalog`）浏览并直接在 IDE 中打开对应实验台。\n\
- **组成原理**：`cs408_simulate_logic_or_alu`（逻辑门真值表、补码 ALU/Booth、IEEE 754）与 `cs408_simulate_cpu_and_cache`（RV32I 5 级流水线冒险/CPI、Cache 映射与写回脏位）。\n\
- **计算机网络**：`cs408_simulate_network`（CRC 模 2 验错、停等/GBN/SR 滑动窗口丢包、CIDR 最长前缀、IPv4 分片、OSPF/RIP、TCP Reno/Tahoe 拥塞控制）。\n\
- **操作系统与数据结构**：`cs408_simulate_os`（进程调度、银行家算法、页面置换/Belady 异常、磁盘调度、inode）与 `cs408_simulate_ds`（AVL/红黑树、B 树分裂、KMP nextval、哈希 ASL、AOE 关键路径）。\n";
    std::fs::write(rules_dir.join("AGENTS.md"), rules_md.as_bytes())
        .map_err(|_| "无法写入 AGY 规则说明。".to_string())?;

    Ok(settings_path)
}

impl AgentBridgeState {
    async fn request_tool(
        &self,
        app: Option<&AppHandle>,
        name: String,
        arguments: Value,
        run_id: Option<String>,
    ) -> BridgeResolution {
        let Some(app) = app else {
            return BridgeResolution {
                result: json!({}),
                error: Some("Seamind 界面未挂载（测试或无头模式）。".to_string()),
            };
        };
        let request_id = Uuid::new_v4().to_string();
        let (sender, receiver) = oneshot::channel();
        if let Err(error) = self.insert_pending(request_id.clone(), sender) {
            return BridgeResolution {
                result: json!({}),
                error: Some(error),
            };
        }
        if app
            .emit(
                "seamind-cli-tool-request",
                CliToolRequest {
                    run_id,
                    request_id: request_id.clone(),
                    name,
                    arguments,
                },
            )
            .is_err()
        {
            self.remove_pending(&request_id);
            return BridgeResolution {
                result: json!({}),
                error: Some("Seamind 界面暂时无法接收 CLI 工具请求。".to_string()),
            };
        }
        match tokio::time::timeout(MCP_CALL_TIMEOUT, receiver).await {
            Ok(Ok(resolution)) => resolution,
            Ok(Err(_)) => {
                self.remove_pending(&request_id);
                BridgeResolution {
                    result: json!({}),
                    error: Some("Seamind 界面已关闭，工具请求没有完成。".to_string()),
                }
            }
            Err(_) => {
                self.remove_pending(&request_id);
                BridgeResolution {
                    result: json!({}),
                    error: Some("等待 Seamind 处理 CLI 工具请求超时。".to_string()),
                }
            }
        }
    }

    async fn request_resource(
        &self,
        app: Option<&AppHandle>,
        uri: String,
        run_id: Option<String>,
    ) -> BridgeResolution {
        let Some(app) = app else {
            return BridgeResolution {
                result: json!({}),
                error: Some("Seamind 界面未挂载（测试或无头模式）。".to_string()),
            };
        };
        let request_id = Uuid::new_v4().to_string();
        let (sender, receiver) = oneshot::channel();
        if let Err(error) = self.insert_pending_resource(request_id.clone(), sender) {
            return BridgeResolution {
                result: json!({}),
                error: Some(error),
            };
        }
        if app
            .emit(
                "seamind-cli-resource-request",
                CliResourceRequest {
                    run_id,
                    request_id: request_id.clone(),
                    uri,
                },
            )
            .is_err()
        {
            self.remove_pending_resource(&request_id);
            return BridgeResolution {
                result: json!({}),
                error: Some("Seamind 界面暂时无法读取 MCP 资源。".to_string()),
            };
        }
        match tokio::time::timeout(Duration::from_secs(30), receiver).await {
            Ok(Ok(resolution)) => resolution,
            Ok(Err(_)) => {
                self.remove_pending_resource(&request_id);
                BridgeResolution {
                    result: json!({}),
                    error: Some("Seamind 界面已关闭，资源读取中断。".to_string()),
                }
            }
            Err(_) => {
                self.remove_pending_resource(&request_id);
                BridgeResolution {
                    result: json!({}),
                    error: Some("读取 Seamind MCP 资源超时。".to_string()),
                }
            }
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentBridgeStatus {
    pub ready: bool,
    pub endpoint: Option<String>,
    pub session_id: String,
    pub protocol_version: String,
    pub tool_count: usize,
    pub tool_names: Vec<String>,
    pub resource_count: usize,
    pub prompt_count: usize,
    pub total_calls: u64,
    pub last_tool_name: Option<String>,
    pub last_call_at_ms: Option<u64>,
    pub last_client_info: Option<String>,
}

#[tauri::command]
pub fn agent_bridge_status(state: State<'_, AgentBridgeState>) -> Result<AgentBridgeStatus, String> {
    let inner = state
        .0
        .lock()
        .map_err(|_| "Seamind MCP 状态不可用。".to_string())?;
    let tool_names: Vec<String> = inner
        .tools
        .iter()
        .filter_map(|t| t.get("name").and_then(Value::as_str).map(String::from))
        .collect();
    let resource_count = if inner.resources.is_empty() {
        default_mcp_resources().len()
    } else {
        inner.resources.len()
    };
    Ok(AgentBridgeStatus {
        ready: inner.endpoint.is_some() && inner.token.is_some(),
        endpoint: inner.endpoint.clone(),
        session_id: inner.session_id.clone(),
        protocol_version: inner
            .last_protocol_version
            .clone()
            .unwrap_or_else(|| DEFAULT_MCP_PROTOCOL_VERSION.to_string()),
        tool_count: tool_names.len(),
        tool_names,
        resource_count,
        prompt_count: builtin_mcp_prompts().len(),
        total_calls: inner.total_calls,
        last_tool_name: inner.last_tool_name.clone(),
        last_call_at_ms: inner.last_call_at_ms,
        last_client_info: inner.last_client_info.clone(),
    })
}

#[tauri::command]
pub fn agent_bridge_set_tools(
    state: State<'_, AgentBridgeState>,
    tools: Vec<Value>,
) -> Result<(), String> {
    state.set_tools(tools)
}

#[tauri::command]
pub fn agent_bridge_set_resources(
    state: State<'_, AgentBridgeState>,
    resources: Vec<Value>,
) -> Result<(), String> {
    state.set_resources(resources)
}

#[tauri::command]
pub fn agent_bridge_resolve(
    state: State<'_, AgentBridgeState>,
    request_id: String,
    result: Value,
    error: Option<String>,
) -> Result<(), String> {
    let sender = state
        .0
        .lock()
        .map_err(|_| "Seamind MCP 状态不可用。".to_string())?
        .pending
        .remove(&request_id)
        .ok_or_else(|| "MCP 工具请求已结束或超时。".to_string())?;
    let _ = sender.send(BridgeResolution { result, error });
    Ok(())
}

#[tauri::command]
pub fn agent_bridge_resolve_resource(
    state: State<'_, AgentBridgeState>,
    request_id: String,
    result: Value,
    error: Option<String>,
) -> Result<(), String> {
    let sender = state
        .0
        .lock()
        .map_err(|_| "Seamind MCP 状态不可用。".to_string())?
        .pending_resources
        .remove(&request_id)
        .ok_or_else(|| "MCP 资源请求已结束或超时。".to_string())?;
    let _ = sender.send(BridgeResolution { result, error });
    Ok(())
}

fn build_mcp_router(context: HttpContext) -> Router {
    Router::new()
        .route(
            "/mcp",
            post(handle_mcp_post)
                .get(handle_mcp_get)
                .delete(handle_mcp_delete),
        )
        .layer(DefaultBodyLimit::max(MAX_MCP_BODY_BYTES))
        .with_state(context)
}

fn verify_mcp_headers(
    context: &HttpContext,
    headers: &HeaderMap,
) -> Result<(String, Option<Arc<CliScope>>), Response> {
    let (_, token, session_id) = match context.bridge.credentials() {
        Ok(creds) => creds,
        Err(error) => {
            return Err(mcp_error(
                StatusCode::SERVICE_UNAVAILABLE,
                Value::Null,
                -32603,
                &error,
                None,
            ));
        }
    };
    let expected = format!("Bearer {token}");
    let supplied = headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default();
    let scope = supplied.strip_prefix("Bearer ").and_then(|key| {
        context.bridge.0.lock().ok()?.scopes.get(key).cloned()
    });
    if supplied != expected && scope.is_none() {
        return Err(mcp_error(
            StatusCode::UNAUTHORIZED,
            Value::Null,
            -32001,
            "MCP 授权失败。",
            None,
        ));
    }
    if let Some(origin) = headers
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok())
    {
        if !origin.starts_with("http://127.0.0.1:") && !origin.starts_with("http://localhost:") {
            return Err(mcp_error(
                StatusCode::FORBIDDEN,
                Value::Null,
                -32002,
                "拒绝非本机 MCP 请求。",
                None,
            ));
        }
    }
    Ok((session_id, scope))
}

fn with_mcp_headers(mut response: Response, session_id: Option<&str>, proto: Option<&str>) -> Response {
    if let Some(sid) = session_id {
        if let Ok(val) = HeaderValue::from_str(sid) {
            response
                .headers_mut()
                .insert(HeaderName::from_static("mcp-session-id"), val);
        }
    }
    if let Some(ver) = proto {
        if let Ok(val) = HeaderValue::from_str(ver) {
            response
                .headers_mut()
                .insert(HeaderName::from_static("mcp-protocol-version"), val);
        }
    }
    response
}

async fn handle_mcp_get(AxumState(context): AxumState<HttpContext>, headers: HeaderMap) -> Response {
    let (session_id, _) = match verify_mcp_headers(&context, &headers) {
        Ok(sid) => sid,
        Err(resp) => return resp,
    };
    let mut response = StatusCode::METHOD_NOT_ALLOWED.into_response();
    response
        .headers_mut()
        .insert(header::ALLOW, HeaderValue::from_static("POST, DELETE"));
    with_mcp_headers(response, Some(&session_id), None)
}

async fn handle_mcp_delete(
    AxumState(context): AxumState<HttpContext>,
    headers: HeaderMap,
) -> Response {
    let (session_id, _) = match verify_mcp_headers(&context, &headers) {
        Ok(sid) => sid,
        Err(resp) => return resp,
    };
    with_mcp_headers(StatusCode::NO_CONTENT.into_response(), Some(&session_id), None)
}

async fn dispatch_single_rpc(
    context: &HttpContext,
    scope: Option<&CliScope>,
    body: Value,
) -> Option<(StatusCode, Value, Option<String>)> {
    let id = body.get("id").cloned().unwrap_or(Value::Null);
    let method = body
        .get("method")
        .and_then(Value::as_str)
        .unwrap_or_default();

    if body.get("jsonrpc").and_then(Value::as_str) != Some("2.0") || method.is_empty() {
        return Some((
            StatusCode::BAD_REQUEST,
            json!({
                "jsonrpc": "2.0",
                "id": id,
                "error": { "code": -32600, "message": "无效的 JSON-RPC 请求。" }
            }),
            None,
        ));
    }

    if method.starts_with("notifications/") && body.get("id").is_none() {
        return None;
    }

    let mut negotiated_proto: Option<String> = None;
    let result = match method {
        "initialize" => {
            let requested = body
                .pointer("/params/protocolVersion")
                .and_then(Value::as_str)
                .unwrap_or(DEFAULT_MCP_PROTOCOL_VERSION)
                .to_string();
            let client_name = body
                .pointer("/params/clientInfo/name")
                .and_then(Value::as_str)
                .map(|n| {
                    let ver = body
                        .pointer("/params/clientInfo/version")
                        .and_then(Value::as_str)
                        .unwrap_or("");
                    if ver.is_empty() {
                        n.to_string()
                    } else {
                        format!("{n}/{ver}")
                    }
                });
            context
                .bridge
                .record_client_init(client_name, requested.clone());
            negotiated_proto = Some(requested.clone());
            json!({
                "protocolVersion": requested,
                "capabilities": {
                    "tools": { "listChanged": false },
                    "resources": { "subscribe": false, "listChanged": false },
                    "prompts": { "listChanged": false }
                },
                "serverInfo": { "name": "seamind", "version": "0.2.0" },
                "instructions": "先调用 seamind_get_workspace_state 感知当前工作区现场。只读查询工具（list/get/search/read/outline/inspect）可直接执行；涉及知识库文档修订（优先用 knowledge_propose_section_patch 按章节精准补丁）、新建文档、逻辑导图、思维导图、知识发布清单、任务修改、学习路径、收藏分类、电子书笔记与终端命令的 propose 工具会在 Seamind 应用中弹出预览确认框，等待用户确认后才会写入。"
            })
        }
        "ping" => json!({}),
        "tools/list" if scope.is_some() => json!({ "tools": scope.unwrap().tools }),
        "tools/list" => match context.bridge.tools() {
            Ok(tools) => json!({ "tools": tools }),
            Err(error) => {
                return Some((
                    StatusCode::SERVICE_UNAVAILABLE,
                    json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "error": { "code": -32603, "message": error }
                    }),
                    None,
                ));
            }
        },
        "tools/call" => {
            let params = body.get("params").cloned().unwrap_or(Value::Null);
            let Some(name) = params.get("name").and_then(Value::as_str) else {
                return Some((
                    StatusCode::BAD_REQUEST,
                    json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "error": { "code": -32602, "message": "缺少工具名称。" }
                    }),
                    None,
                ));
            };
            let arguments = params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));
            let contains = |tools: &[Value]| {
                tools.iter().any(|tool| tool.get("name").and_then(Value::as_str) == Some(name))
            };
            let allowed = match scope {
                Some(s) => contains(&s.tools),
                None => context.bridge.0.lock().is_ok_and(|inner| contains(&inner.tools)),
            };
            if !allowed {
                return Some((
                    StatusCode::OK,
                    json!({
                        "jsonrpc": "2.0", "id": id,
                        "error": { "code": -32602, "message": "此工具不在当前会话的范围内。" }
                    }),
                    None,
                ));
            }
            context.bridge.record_tool_call(name);
            let resolution = context
                .bridge
                .request_tool(
                    context.app.as_ref(),
                    name.to_string(),
                    arguments,
                    scope.map(|s| s.run_id.clone()),
                )
                .await;
            match resolution.error {
                Some(error) => {
                    json!({ "content": [{ "type": "text", "text": error }], "isError": true })
                }
                None => resolution.result,
            }
        }
        "resources/list" => match context.bridge.resources() {
            Ok(resources) => json!({ "resources": resources }),
            Err(error) => {
                return Some((
                    StatusCode::SERVICE_UNAVAILABLE,
                    json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "error": { "code": -32603, "message": error }
                    }),
                    None,
                ));
            }
        },
        "resources/templates/list" => json!({ "resourceTemplates": [] }),
        "resources/read" => {
            let Some(uri) = body.pointer("/params/uri").and_then(Value::as_str) else {
                return Some((
                    StatusCode::BAD_REQUEST,
                    json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "error": { "code": -32602, "message": "缺少资源 URI。" }
                    }),
                    None,
                ));
            };
            let resolution = context
                .bridge
                .request_resource(
                    context.app.as_ref(),
                    uri.to_string(),
                    scope.map(|s| s.run_id.clone()),
                )
                .await;
            match resolution.error {
                Some(error) => {
                    return Some((
                        StatusCode::OK,
                        json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "error": { "code": -32004, "message": error }
                        }),
                        None,
                    ));
                }
                None => resolution.result,
            }
        }
        "prompts/list" => json!({ "prompts": builtin_mcp_prompts() }),
        "prompts/get" => {
            let Some(name) = body.pointer("/params/name").and_then(Value::as_str) else {
                return Some((
                    StatusCode::BAD_REQUEST,
                    json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "error": { "code": -32602, "message": "缺少 Prompt 名称。" }
                    }),
                    None,
                ));
            };
            let args = body
                .pointer("/params/arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));
            match render_mcp_prompt(name, &args) {
                Ok(rendered) => rendered,
                Err(error) => {
                    return Some((
                        StatusCode::OK,
                        json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "error": { "code": -32602, "message": error }
                        }),
                        None,
                    ));
                }
            }
        }
        _ => {
            return Some((
                StatusCode::OK,
                json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "error": { "code": -32601, "message": format!("不支持的 MCP 方法：{method}") }
                }),
                None,
            ));
        }
    };

    Some((
        StatusCode::OK,
        json!({ "jsonrpc": "2.0", "id": id, "result": result }),
        negotiated_proto,
    ))
}

async fn handle_mcp_post(
    AxumState(context): AxumState<HttpContext>,
    headers: HeaderMap,
    axum::extract::Json(body): axum::extract::Json<Value>,
) -> Response {
    if body.to_string().len() > MAX_MCP_BODY_BYTES {
        return mcp_error(
            StatusCode::PAYLOAD_TOO_LARGE,
            Value::Null,
            -32600,
            "请求超过大小上限。",
            None,
        );
    }
    let (session_id, scope) = match verify_mcp_headers(&context, &headers) {
        Ok(sid) => sid,
        Err(resp) => return resp,
    };
    let req_proto = headers
        .get("mcp-protocol-version")
        .and_then(|v| v.to_str().ok())
        .map(String::from);

    if let Value::Array(items) = body {
        if items.is_empty() {
            return mcp_error(
                StatusCode::BAD_REQUEST,
                Value::Null,
                -32600,
                "空的 JSON-RPC 批处理请求。",
                Some(&session_id),
            );
        }
        let mut replies: Vec<Value> = Vec::with_capacity(items.len());
        let mut proto = req_proto;
        for item in items {
            if let Some((_, payload, negotiated)) = dispatch_single_rpc(&context, scope.as_deref(), item).await {
                if negotiated.is_some() {
                    proto = negotiated;
                }
                replies.push(payload);
            }
        }
        if replies.is_empty() {
            return with_mcp_headers(
                StatusCode::ACCEPTED.into_response(),
                Some(&session_id),
                proto.as_deref(),
            );
        }
        return with_mcp_headers(
            (StatusCode::OK, axum::Json(Value::Array(replies))).into_response(),
            Some(&session_id),
            proto.as_deref(),
        );
    }

    match dispatch_single_rpc(&context, scope.as_deref(), body).await {
        None => with_mcp_headers(
            StatusCode::ACCEPTED.into_response(),
            Some(&session_id),
            req_proto.as_deref(),
        ),
        Some((status, payload, negotiated)) => with_mcp_headers(
            (status, axum::Json(payload)).into_response(),
            Some(&session_id),
            negotiated.as_deref().or(req_proto.as_deref()),
        ),
    }
}

fn mcp_error(
    status: StatusCode,
    id: Value,
    code: i64,
    message: &str,
    session_id: Option<&str>,
) -> Response {
    let resp = (
        status,
        axum::Json(json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": { "code": code, "message": message }
        })),
    )
        .into_response();
    with_mcp_headers(resp, session_id, None)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_test_bridge() -> (AgentBridgeState, HttpContext, String) {
        let bridge = AgentBridgeState::default();
        let token = "test-secret-token".to_string();
        {
            let mut inner = bridge.0.lock().unwrap();
            inner.endpoint = Some("http://127.0.0.1:43210/mcp".to_string());
            inner.token = Some(token.clone());
            inner.session_id = "seamind-test-session".to_string();
            inner.tools = vec![json!({
                "name": "seamind_get_workspace_state",
                "description": "Read workspace state",
                "inputSchema": { "type": "object", "properties": {} }
            })];
        }
        let ctx = HttpContext {
            app: None,
            bridge: bridge.clone(),
        };
        (bridge, ctx, token)
    }

    #[tokio::test]
    async fn scoped_cli_catalog_is_isolated_and_revoked_on_drop() {
        let (bridge, ctx, _) = make_test_bridge();
        let session = bridge.create_scoped_cli_session(None, Some((
            "run-a".into(), vec![json!({ "name": "tasks_list" })],
        ))).unwrap();
        let mut headers = HeaderMap::new();
        headers.insert(header::AUTHORIZATION, format!("Bearer {}", session.token).parse().unwrap());
        let (_, scope) = verify_mcp_headers(&ctx, &headers).unwrap();
        let list = json!({"jsonrpc":"2.0","id":1,"method":"tools/list"});
        let (_, a, _) = dispatch_single_rpc(&ctx, scope.as_deref(), list.clone()).await.unwrap();
        let (_, b, _) = dispatch_single_rpc(&ctx, None, list).await.unwrap();
        assert_eq!(a["result"]["tools"][0]["name"], "tasks_list");
        assert_eq!(b["result"]["tools"][0]["name"], "seamind_get_workspace_state");
        let call = json!({"jsonrpc":"2.0","id":2,"method":"tools/call",
            "params":{"name":"seamind_get_workspace_state"}});
        let (_, denied, _) = dispatch_single_rpc(&ctx, scope.as_deref(), call).await.unwrap();
        assert_eq!(denied["error"]["code"], -32602);
        let _ = std::fs::remove_file(&session.config_path);
        let _ = std::fs::remove_dir_all(&session.agy_workspace_dir);
        drop(session);
        assert!(verify_mcp_headers(&ctx, &headers).is_err());
    }

    #[test]
    fn agy_plugin_bundle_avoids_duplicate_mcp_config_and_writes_trust_settings() {
        let dir = std::env::temp_dir().join(format!("seamind-bundle-test-{}", Uuid::new_v4()));
        let settings_path = write_agy_plugin_bundle(
            &dir,
            "http://127.0.0.1:12345/mcp",
            "tok-abc",
            Some("C:\\Users\\demo\\project"),
        )
        .expect("bundle should succeed");

        assert!(dir.join(".agents/plugins/seamind/plugin.json").is_file());
        assert!(dir.join(".agents/plugins/seamind/mcp_config.json").is_file());
        assert!(dir.join(".agents/plugins/seamind/rules/AGENTS.md").is_file());
        // Must NOT write duplicate `.agents/mcp_config.json` (causes 2x connection in agy)
        assert!(!dir.join(".agents/mcp_config.json").exists());
        assert!(settings_path.is_file());
        assert!(dir.join(".gemini/settings.json").is_file());

        let settings: Value =
            serde_json::from_str(&std::fs::read_to_string(&settings_path).unwrap()).unwrap();
        let trusted = settings["trustedWorkspaces"].as_array().unwrap();
        assert_eq!(trusted.len(), 2);
        let allow = settings["permissions"]["allow"].as_array().unwrap();
        assert!(allow.iter().any(|v| v == "mcp(seamind_seamind/*)"));
        assert!(allow.iter().any(|v| v == "mcp(seamind/*)"));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn mcp_streamable_http_lifecycle_handles_auth_init_list_resources_prompts_and_delete() {
        let (_, ctx, token) = make_test_bridge();
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server_task = tokio::spawn(async move {
            let _ = axum::serve(listener, build_mcp_router(ctx)).await;
        });

        let url = format!("http://{addr}/mcp");
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let auth = format!("Bearer {token}");

        // 1) Unauthorized POST -> 401
        let unauth = client
            .post(&url)
            .json(&json!({"jsonrpc":"2.0","id":1,"method":"ping"}))
            .send()
            .await
            .unwrap();
        assert_eq!(unauth.status().as_u16(), 401);

        // 2) Non-localhost Origin -> 403
        let bad_origin = client
            .post(&url)
            .header("authorization", &auth)
            .header("origin", "https://evil.example.com")
            .json(&json!({"jsonrpc":"2.0","id":1,"method":"ping"}))
            .send()
            .await
            .unwrap();
        assert_eq!(bad_origin.status().as_u16(), 403);

        // 3) server/discover -> 200 with JSON-RPC -32601 (clean agy fallback)
        let discover = client
            .post(&url)
            .header("authorization", &auth)
            .json(&json!({"jsonrpc":"2.0","id":1,"method":"server/discover","params":{}}))
            .send()
            .await
            .unwrap();
        assert_eq!(discover.status().as_u16(), 200);
        let discover_json: Value = discover.json().await.unwrap();
        assert_eq!(discover_json["error"]["code"], -32601);

        // 4) initialize -> 200 with Mcp-Session-Id + capabilities
        let init = client
            .post(&url)
            .header("authorization", &auth)
            .json(&json!({
                "jsonrpc":"2.0",
                "id":2,
                "method":"initialize",
                "params":{
                    "protocolVersion":"2025-11-25",
                    "clientInfo":{"name":"antigravity-client","version":"1.6.4"}
                }
            }))
            .send()
            .await
            .unwrap();
        assert_eq!(init.status().as_u16(), 200);
        assert_eq!(
            init.headers()
                .get("mcp-session-id")
                .and_then(|v| v.to_str().ok()),
            Some("seamind-test-session")
        );
        let init_json: Value = init.json().await.unwrap();
        assert_eq!(init_json["result"]["protocolVersion"], "2025-11-25");
        assert!(init_json["result"]["capabilities"]["resources"].is_object());
        assert!(init_json["result"]["capabilities"]["prompts"].is_object());

        // 5) GET /mcp -> 405 with Allow: POST, DELETE
        let get_resp = client
            .get(&url)
            .header("authorization", &auth)
            .send()
            .await
            .unwrap();
        assert_eq!(get_resp.status().as_u16(), 405);
        assert_eq!(
            get_resp
                .headers()
                .get("allow")
                .and_then(|v| v.to_str().ok()),
            Some("POST, DELETE")
        );

        // 6) notifications/initialized -> 202 Accepted
        let notif = client
            .post(&url)
            .header("authorization", &auth)
            .json(&json!({"jsonrpc":"2.0","method":"notifications/initialized","params":{}}))
            .send()
            .await
            .unwrap();
        assert_eq!(notif.status().as_u16(), 202);

        // 7) Batch tools/list + resources/list + prompts/list + prompts/get
        let batch = client
            .post(&url)
            .header("authorization", &auth)
            .json(&json!([
                {"jsonrpc":"2.0","id":3,"method":"tools/list","params":{}},
                {"jsonrpc":"2.0","id":4,"method":"resources/list","params":{}},
                {"jsonrpc":"2.0","id":5,"method":"prompts/list","params":{}},
                {"jsonrpc":"2.0","id":6,"method":"prompts/get","params":{"name":"knowledge_patch_section","arguments":{"heading":"总结","goal":"补充复杂度分析"}}}
            ]))
            .send()
            .await
            .unwrap();
        assert_eq!(batch.status().as_u16(), 200);
        let batch_json: Value = batch.json().await.unwrap();
        let arr = batch_json.as_array().unwrap();
        assert_eq!(arr.len(), 4);
        assert_eq!(arr[0]["result"]["tools"].as_array().unwrap().len(), 1);
        assert!(arr[1]["result"]["resources"].as_array().unwrap().len() >= 5);
        assert!(arr[2]["result"]["prompts"].as_array().unwrap().len() >= 5);
        assert!(arr[3]["result"]["messages"][0]["content"]["text"]
            .as_str()
            .unwrap()
            .contains("knowledge_propose_section_patch"));

        // 8) DELETE /mcp -> 204 No Content
        let del = client
            .delete(&url)
            .header("authorization", &auth)
            .send()
            .await
            .unwrap();
        assert_eq!(del.status().as_u16(), 204);

        server_task.abort();
    }
}
