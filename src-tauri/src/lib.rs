use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{Manager, State};
use tauri_plugin_dialog::DialogExt;
use uuid::Uuid;

const MAX_NESTING_DEPTH: usize = 3;
const ALLOWED_CONTAINER_TYPES: &[&str] = &[
  "step", "decision", "group", "input", "output", "external",
  "split", "combine", "if_else", "multi_split", "end", "ai",
];
const ALLOWED_COLORS: &[&str] = &["blue", "green", "yellow", "purple", "red", "orange", "gray"];
const ALLOWED_CONTROL_FLOW: &[&str] = &["THEN", "AND", "OR", "XOR", "LOOP", "ERROR"];
const ALLOWED_MERGE_LOGIC: &[&str] = &["AND", "OR", "XOR"];
const ALLOWED_COMMENT_TARGETS: &[&str] = &["container", "connection"];
const ALLOWED_COMMENT_STATUSES: &[&str] = &["open", "resolved"];

struct AppDb {
  conn: Mutex<Connection>,
  delete_challenges: Mutex<HashMap<String, DeleteChallenge>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Project {
  id: String,
  name: String,
  description: String,
  created_at: String,
  updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Workflow {
  id: String,
  project_id: String,
  name: String,
  description: String,
  created_at: String,
  updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Container {
  id: String,
  workflow_id: String,
  parent_container_id: Option<String>,
  title: String,
  description: String,
  container_type: String,
  color: String,
  position_index: i64,
  metadata: Value,
  #[serde(rename = "x")]
  pos_x: Option<f64>,
  #[serde(rename = "y")]
  pos_y: Option<f64>,
  created_at: String,
  updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FlowConnection {
  id: String,
  workflow_id: String,
  from_container_id: String,
  to_container_id: String,
  control_flow_type: String,
  label: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MergeNode {
  id: String,
  workflow_id: String,
  target_container_id: String,
  merge_logic_type: String,
  label: Option<String>,
  created_at: String,
  updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FlowComment {
  id: String,
  workflow_id: String,
  target_type: String,
  target_id: String,
  author: String,
  source: String,
  body: String,
  status: String,
  parent_comment_id: Option<String>,
  created_at: String,
  updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ImportSource {
  id: String,
  source_project_id: String,
  target_project_id: String,
  imported_at: String,
  notes: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ContainerTemplate {
  id: String,
  name: String,
  title: String,
  description: String,
  container_type: String,
  color: String,
  metadata: Value,
  created_at: String,
  updated_at: String,
}

/// The JSON file a map is kept in step with, and what both looked like when they last agreed.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct WorkflowFile {
  workflow_id: String,
  path: String,
  synced: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct MapFile {
  text: String,
  /// Changes whenever the file is written.
  stamp: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct AppStateSnapshot {
  projects: Vec<Project>,
  workflows: Vec<Workflow>,
  containers: Vec<Container>,
  connections: Vec<FlowConnection>,
  merge_nodes: Vec<MergeNode>,
  comments: Vec<FlowComment>,
  import_sources: Vec<ImportSource>,
  container_templates: Vec<ContainerTemplate>,
  workflow_files: Vec<WorkflowFile>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ContainerInput {
  workflow_id: String,
  parent_container_id: Option<String>,
  title: String,
  description: Option<String>,
  container_type: String,
  color: String,
  position_index: Option<i64>,
  metadata: Option<Value>,
  x: Option<f64>,
  y: Option<f64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ContainerUpdateInput {
  id: String,
  parent_container_id: Option<String>,
  title: String,
  description: Option<String>,
  container_type: String,
  color: String,
  position_index: i64,
  metadata: Option<Value>,
  x: Option<f64>,
  y: Option<f64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ConnectionInput {
  workflow_id: String,
  from_container_id: String,
  to_container_id: String,
  control_flow_type: String,
  label: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ConnectionUpdateInput {
  id: String,
  from_container_id: String,
  to_container_id: String,
  control_flow_type: String,
  label: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MergeNodeInput {
  workflow_id: String,
  target_container_id: String,
  merge_logic_type: String,
  label: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct MergeNodeUpdateInput {
  id: String,
  target_container_id: String,
  merge_logic_type: String,
  label: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CommentInput {
  workflow_id: String,
  target_type: String,
  target_id: String,
  author: Option<String>,
  source: Option<String>,
  body: String,
  status: Option<String>,
  parent_comment_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CommentUpdateInput {
  id: String,
  author: Option<String>,
  source: Option<String>,
  body: String,
  status: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReuseWorkflowInput {
  source_project_id: String,
  source_workflow_id: String,
  target_project_id: String,
  new_workflow_name: Option<String>,
  notes: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ContainerTemplateInput {
  name: String,
  title: String,
  description: Option<String>,
  container_type: String,
  color: String,
  metadata: Option<Value>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct InsertContainerTemplateInput {
  workflow_id: String,
  template_id: String,
  parent_container_id: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ImportWorkflowResult {
  workflow: Workflow,
  imported_container_count: usize,
  imported_connection_count: usize,
}

#[derive(Debug, Clone)]
struct DeleteChallenge {
  code: String,
  target_kind: String,
  target_id: String,
  expires_at: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct DeleteChallengeResponse {
  token: String,
  challenge_code: String,
  expires_in_seconds: u64,
  affected_workflow_count: Option<u64>,
  affected_container_count: Option<u64>,
  affected_connection_count: Option<u64>,
}

fn default_metadata() -> Value {
  json!({})
}

/// JSON import/export contract for a single workflow. This replaces the legacy
/// custom text format; export produces this shape and import consumes it.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkflowExport {
  name: String,
  #[serde(default)]
  description: String,
  #[serde(default)]
  containers: Vec<ParsedContainer>,
  #[serde(default)]
  connections: Vec<ParsedConnection>,
  #[serde(default)]
  merge_nodes: Vec<ParsedMergeNode>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ParsedContainer {
  id: String,
  title: String,
  #[serde(default)]
  description: String,
  container_type: String,
  color: String,
  #[serde(default)]
  parent_id: Option<String>,
  #[serde(default)]
  position_index: Option<i64>,
  #[serde(default)]
  x: Option<f64>,
  #[serde(default)]
  y: Option<f64>,
  #[serde(default = "default_metadata")]
  metadata: Value,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ParsedConnection {
  #[serde(default)]
  id: Option<String>,
  from: String,
  to: String,
  control_flow_type: String,
  #[serde(default)]
  label: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ParsedMergeNode {
  target: String,
  merge_logic_type: String,
  #[serde(default)]
  label: Option<String>,
}

fn now_epoch_string() -> String {
  SystemTime::now()
    .duration_since(UNIX_EPOCH)
    .map(|d| d.as_secs().to_string())
    .unwrap_or_else(|_| "0".to_string())
}

fn now_epoch_seconds() -> u64 {
  SystemTime::now()
    .duration_since(UNIX_EPOCH)
    .map(|d| d.as_secs())
    .unwrap_or(0)
}

fn generate_five_digit_code() -> String {
  let value = (Uuid::new_v4().as_u128() % 90000) + 10000;
  format!("{value:05}")
}

fn validate_container_type(value: &str) -> Result<(), String> {
  let normalized = value.trim().to_lowercase();
  if ALLOWED_CONTAINER_TYPES.contains(&normalized.as_str()) {
    Ok(())
  } else {
    Err(format!("Unsupported container type: {value}"))
  }
}

fn validate_color(value: &str) -> Result<(), String> {
  let normalized = value.trim().to_lowercase();
  if ALLOWED_COLORS.contains(&normalized.as_str()) {
    Ok(())
  } else {
    Err(format!("Unsupported color: {value}"))
  }
}

fn validate_control_flow(value: &str) -> Result<String, String> {
  let normalized = value.trim().to_uppercase();
  if ALLOWED_CONTROL_FLOW.contains(&normalized.as_str()) {
    Ok(normalized)
  } else {
    Err(format!("Unsupported control flow type: {value}"))
  }
}

fn validate_merge_logic(value: &str) -> Result<String, String> {
  let normalized = value.trim().to_uppercase();
  if ALLOWED_MERGE_LOGIC.contains(&normalized.as_str()) {
    Ok(normalized)
  } else {
    Err(format!("Unsupported merge logic type: {value}"))
  }
}

fn validate_comment_target_type(value: &str) -> Result<String, String> {
  let normalized = value.trim().to_lowercase();
  if ALLOWED_COMMENT_TARGETS.contains(&normalized.as_str()) {
    Ok(normalized)
  } else {
    Err(format!("Unsupported comment target type: {value}"))
  }
}

fn validate_comment_status(value: &str) -> Result<String, String> {
  let normalized = value.trim().to_lowercase();
  if ALLOWED_COMMENT_STATUSES.contains(&normalized.as_str()) {
    Ok(normalized)
  } else {
    Err(format!("Unsupported comment status: {value}"))
  }
}

fn open_database(app: &tauri::App) -> Result<Connection, String> {
  let app_data_dir = app
    .path()
    .app_data_dir()
    .map_err(|e| format!("Failed to resolve app data directory: {e}"))?;
  fs::create_dir_all(&app_data_dir).map_err(|e| format!("Failed to create app data directory: {e}"))?;
  let db_path = app_data_dir.join("flowchartmaker.db");
  let conn = Connection::open(db_path).map_err(|e| format!("Failed to open sqlite database: {e}"))?;
  init_schema(&conn)?;
  Ok(conn)
}

fn init_schema(conn: &Connection) -> Result<(), String> {
  conn
    .execute("PRAGMA foreign_keys = ON", [])
    .map_err(|e| format!("Failed to enable foreign keys: {e}"))?;
  conn
    .execute_batch(
      r#"
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS workflows (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS containers (
        id TEXT PRIMARY KEY,
        workflow_id TEXT NOT NULL,
        parent_container_id TEXT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        container_type TEXT NOT NULL,
        color TEXT NOT NULL,
        position_index INTEGER NOT NULL,
        metadata TEXT NOT NULL DEFAULT '{}',
        pos_x REAL NULL,
        pos_y REAL NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(workflow_id) REFERENCES workflows(id) ON DELETE CASCADE,
        FOREIGN KEY(parent_container_id) REFERENCES containers(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS connections (
        id TEXT PRIMARY KEY,
        workflow_id TEXT NOT NULL,
        from_container_id TEXT NOT NULL,
        to_container_id TEXT NOT NULL,
        control_flow_type TEXT NOT NULL,
        label TEXT NULL,
        FOREIGN KEY(workflow_id) REFERENCES workflows(id) ON DELETE CASCADE,
        FOREIGN KEY(from_container_id) REFERENCES containers(id) ON DELETE CASCADE,
        FOREIGN KEY(to_container_id) REFERENCES containers(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS merge_nodes (
        id TEXT PRIMARY KEY,
        workflow_id TEXT NOT NULL,
        target_container_id TEXT NOT NULL,
        merge_logic_type TEXT NOT NULL,
        label TEXT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(workflow_id, target_container_id),
        FOREIGN KEY(workflow_id) REFERENCES workflows(id) ON DELETE CASCADE,
        FOREIGN KEY(target_container_id) REFERENCES containers(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS comments (
        id TEXT PRIMARY KEY,
        workflow_id TEXT NOT NULL,
        target_type TEXT NOT NULL,
        target_id TEXT NOT NULL,
        author TEXT NOT NULL,
        source TEXT NOT NULL,
        body TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'open',
        parent_comment_id TEXT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(workflow_id) REFERENCES workflows(id) ON DELETE CASCADE,
        FOREIGN KEY(parent_comment_id) REFERENCES comments(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS workflow_files (
        workflow_id TEXT PRIMARY KEY,
        path TEXT NOT NULL,
        synced TEXT NOT NULL,
        FOREIGN KEY(workflow_id) REFERENCES workflows(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS import_sources (
        id TEXT PRIMARY KEY,
        source_project_id TEXT NOT NULL,
        target_project_id TEXT NOT NULL,
        imported_at TEXT NOT NULL,
        notes TEXT NULL,
        FOREIGN KEY(source_project_id) REFERENCES projects(id) ON DELETE CASCADE,
        FOREIGN KEY(target_project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS container_templates (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        container_type TEXT NOT NULL,
        color TEXT NOT NULL,
        metadata TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      "#,
    )
    .map_err(|e| format!("Failed to run schema migrations: {e}"))?;
  ensure_container_position_columns(conn)
}

/// Idempotently adds the free-form canvas position columns to `containers`.
/// There is no schema-version table, so we inspect the existing columns and
/// only run `ALTER TABLE` when a column is missing.
fn ensure_container_position_columns(conn: &Connection) -> Result<(), String> {
  let mut existing: HashSet<String> = HashSet::new();
  {
    let mut stmt = conn
      .prepare("PRAGMA table_info(containers)")
      .map_err(|e| format!("Failed to inspect containers schema: {e}"))?;
    let rows = stmt
      .query_map([], |row| row.get::<_, String>(1))
      .map_err(|e| format!("Failed to read containers schema: {e}"))?;
    for column in rows {
      existing.insert(column.map_err(|e| format!("Failed to read containers column: {e}"))?);
    }
  }
  if !existing.contains("pos_x") {
    conn
      .execute("ALTER TABLE containers ADD COLUMN pos_x REAL NULL", [])
      .map_err(|e| format!("Failed to add containers.pos_x column: {e}"))?;
  }
  if !existing.contains("pos_y") {
    conn
      .execute("ALTER TABLE containers ADD COLUMN pos_y REAL NULL", [])
      .map_err(|e| format!("Failed to add containers.pos_y column: {e}"))?;
  }
  Ok(())
}

fn fetch_projects(conn: &Connection) -> Result<Vec<Project>, String> {
  let mut stmt = conn
    .prepare("SELECT id, name, description, created_at, updated_at FROM projects ORDER BY updated_at DESC")
    .map_err(|e| format!("Failed to prepare projects query: {e}"))?;
  let rows = stmt
    .query_map([], |row| {
      Ok(Project {
        id: row.get(0)?,
        name: row.get(1)?,
        description: row.get(2)?,
        created_at: row.get(3)?,
        updated_at: row.get(4)?,
      })
    })
    .map_err(|e| format!("Failed to fetch projects: {e}"))?;
  rows
    .collect::<Result<Vec<_>, _>>()
    .map_err(|e| format!("Failed to decode projects: {e}"))
}

fn fetch_workflows(conn: &Connection) -> Result<Vec<Workflow>, String> {
  let mut stmt = conn
    .prepare(
      "SELECT id, project_id, name, description, created_at, updated_at
       FROM workflows
       ORDER BY updated_at DESC",
    )
    .map_err(|e| format!("Failed to prepare workflows query: {e}"))?;
  let rows = stmt
    .query_map([], |row| {
      Ok(Workflow {
        id: row.get(0)?,
        project_id: row.get(1)?,
        name: row.get(2)?,
        description: row.get(3)?,
        created_at: row.get(4)?,
        updated_at: row.get(5)?,
      })
    })
    .map_err(|e| format!("Failed to fetch workflows: {e}"))?;
  rows
    .collect::<Result<Vec<_>, _>>()
    .map_err(|e| format!("Failed to decode workflows: {e}"))
}

fn fetch_containers(conn: &Connection) -> Result<Vec<Container>, String> {
  let mut stmt = conn
    .prepare(
      "SELECT id, workflow_id, parent_container_id, title, description, container_type, color, position_index, metadata, pos_x, pos_y, created_at, updated_at
       FROM containers
       ORDER BY workflow_id, position_index ASC",
    )
    .map_err(|e| format!("Failed to prepare containers query: {e}"))?;
  let rows = stmt
    .query_map([], |row| {
      let metadata_str: String = row.get(8)?;
      let metadata = serde_json::from_str(&metadata_str).unwrap_or_else(|_| json!({}));
      Ok(Container {
        id: row.get(0)?,
        workflow_id: row.get(1)?,
        parent_container_id: row.get(2)?,
        title: row.get(3)?,
        description: row.get(4)?,
        container_type: row.get(5)?,
        color: row.get(6)?,
        position_index: row.get(7)?,
        metadata,
        pos_x: row.get(9)?,
        pos_y: row.get(10)?,
        created_at: row.get(11)?,
        updated_at: row.get(12)?,
      })
    })
    .map_err(|e| format!("Failed to fetch containers: {e}"))?;
  rows
    .collect::<Result<Vec<_>, _>>()
    .map_err(|e| format!("Failed to decode containers: {e}"))
}

fn fetch_connections(conn: &Connection) -> Result<Vec<FlowConnection>, String> {
  let mut stmt = conn
    .prepare(
      "SELECT id, workflow_id, from_container_id, to_container_id, control_flow_type, label
       FROM connections
       ORDER BY workflow_id",
    )
    .map_err(|e| format!("Failed to prepare connections query: {e}"))?;
  let rows = stmt
    .query_map([], |row| {
      Ok(FlowConnection {
        id: row.get(0)?,
        workflow_id: row.get(1)?,
        from_container_id: row.get(2)?,
        to_container_id: row.get(3)?,
        control_flow_type: row.get(4)?,
        label: row.get(5)?,
      })
    })
    .map_err(|e| format!("Failed to fetch connections: {e}"))?;
  rows
    .collect::<Result<Vec<_>, _>>()
    .map_err(|e| format!("Failed to decode connections: {e}"))
}

fn fetch_merge_nodes(conn: &Connection) -> Result<Vec<MergeNode>, String> {
  let mut stmt = conn
    .prepare(
      "SELECT id, workflow_id, target_container_id, merge_logic_type, label, created_at, updated_at
       FROM merge_nodes
       ORDER BY workflow_id, updated_at DESC",
    )
    .map_err(|e| format!("Failed to prepare merge nodes query: {e}"))?;
  let rows = stmt
    .query_map([], |row| {
      Ok(MergeNode {
        id: row.get(0)?,
        workflow_id: row.get(1)?,
        target_container_id: row.get(2)?,
        merge_logic_type: row.get(3)?,
        label: row.get(4)?,
        created_at: row.get(5)?,
        updated_at: row.get(6)?,
      })
    })
    .map_err(|e| format!("Failed to fetch merge nodes: {e}"))?;
  rows
    .collect::<Result<Vec<_>, _>>()
    .map_err(|e| format!("Failed to decode merge nodes: {e}"))
}

fn fetch_comments(conn: &Connection) -> Result<Vec<FlowComment>, String> {
  let mut stmt = conn
    .prepare(
      "SELECT id, workflow_id, target_type, target_id, author, source, body, status, parent_comment_id, created_at, updated_at
       FROM comments
       ORDER BY workflow_id, created_at ASC",
    )
    .map_err(|e| format!("Failed to prepare comments query: {e}"))?;
  let rows = stmt
    .query_map([], |row| {
      Ok(FlowComment {
        id: row.get(0)?,
        workflow_id: row.get(1)?,
        target_type: row.get(2)?,
        target_id: row.get(3)?,
        author: row.get(4)?,
        source: row.get(5)?,
        body: row.get(6)?,
        status: row.get(7)?,
        parent_comment_id: row.get(8)?,
        created_at: row.get(9)?,
        updated_at: row.get(10)?,
      })
    })
    .map_err(|e| format!("Failed to fetch comments: {e}"))?;
  rows
    .collect::<Result<Vec<_>, _>>()
    .map_err(|e| format!("Failed to decode comments: {e}"))
}

fn fetch_import_sources(conn: &Connection) -> Result<Vec<ImportSource>, String> {
  let mut stmt = conn
    .prepare(
      "SELECT id, source_project_id, target_project_id, imported_at, notes
       FROM import_sources
       ORDER BY imported_at DESC",
    )
    .map_err(|e| format!("Failed to prepare import sources query: {e}"))?;
  let rows = stmt
    .query_map([], |row| {
      Ok(ImportSource {
        id: row.get(0)?,
        source_project_id: row.get(1)?,
        target_project_id: row.get(2)?,
        imported_at: row.get(3)?,
        notes: row.get(4)?,
      })
    })
    .map_err(|e| format!("Failed to fetch import sources: {e}"))?;
  rows
    .collect::<Result<Vec<_>, _>>()
    .map_err(|e| format!("Failed to decode import sources: {e}"))
}

fn fetch_container_templates(conn: &Connection) -> Result<Vec<ContainerTemplate>, String> {
  let mut stmt = conn
    .prepare(
      "SELECT id, name, title, description, container_type, color, metadata, created_at, updated_at
       FROM container_templates
       ORDER BY updated_at DESC",
    )
    .map_err(|e| format!("Failed to prepare template query: {e}"))?;
  let rows = stmt
    .query_map([], |row| {
      let metadata_str: String = row.get(6)?;
      let metadata = serde_json::from_str(&metadata_str).unwrap_or_else(|_| json!({}));
      Ok(ContainerTemplate {
        id: row.get(0)?,
        name: row.get(1)?,
        title: row.get(2)?,
        description: row.get(3)?,
        container_type: row.get(4)?,
        color: row.get(5)?,
        metadata,
        created_at: row.get(7)?,
        updated_at: row.get(8)?,
      })
    })
    .map_err(|e| format!("Failed to fetch templates: {e}"))?;
  rows
    .collect::<Result<Vec<_>, _>>()
    .map_err(|e| format!("Failed to decode templates: {e}"))
}

fn fetch_workflow_files(conn: &Connection) -> Result<Vec<WorkflowFile>, String> {
  let mut stmt = conn
    .prepare("SELECT workflow_id, path, synced FROM workflow_files")
    .map_err(|e| format!("Failed to prepare map files query: {e}"))?;
  let rows = stmt
    .query_map([], |row| {
      Ok(WorkflowFile {
        workflow_id: row.get(0)?,
        path: row.get(1)?,
        synced: row.get(2)?,
      })
    })
    .map_err(|e| format!("Failed to fetch map files: {e}"))?;
  rows
    .collect::<Result<Vec<_>, _>>()
    .map_err(|e| format!("Failed to decode map files: {e}"))
}

fn fetch_snapshot(conn: &Connection) -> Result<AppStateSnapshot, String> {
  Ok(AppStateSnapshot {
    projects: fetch_projects(conn)?,
    workflows: fetch_workflows(conn)?,
    containers: fetch_containers(conn)?,
    connections: fetch_connections(conn)?,
    merge_nodes: fetch_merge_nodes(conn)?,
    comments: fetch_comments(conn)?,
    import_sources: fetch_import_sources(conn)?,
    container_templates: fetch_container_templates(conn)?,
    workflow_files: fetch_workflow_files(conn)?,
  })
}

fn load_workflow_parent_map(conn: &Connection, workflow_id: &str) -> Result<HashMap<String, Option<String>>, String> {
  let mut stmt = conn
    .prepare("SELECT id, parent_container_id FROM containers WHERE workflow_id = ?1")
    .map_err(|e| format!("Failed to prepare parent map query: {e}"))?;
  let rows = stmt
    .query_map([workflow_id], |row| Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?)))
    .map_err(|e| format!("Failed to query parent map: {e}"))?;
  let pairs = rows
    .collect::<Result<Vec<_>, _>>()
    .map_err(|e| format!("Failed to decode parent map: {e}"))?;
  Ok(pairs.into_iter().collect())
}

fn nesting_depth(parent_map: &HashMap<String, Option<String>>, container_id: &str) -> Result<usize, String> {
  let mut depth = 1usize;
  let mut current = container_id.to_string();
  let mut visited: HashSet<String> = HashSet::new();
  visited.insert(current.clone());
  while let Some(parent) = parent_map.get(&current).and_then(|v| v.clone()) {
    depth += 1;
    if !visited.insert(parent.clone()) {
      return Err("Detected cycle in container nesting".to_string());
    }
    current = parent;
  }
  Ok(depth)
}

fn validate_parent_depth(
  conn: &Connection,
  workflow_id: &str,
  container_id: &str,
  parent_container_id: &Option<String>,
) -> Result<(), String> {
  if let Some(parent_id) = parent_container_id {
    let parent_workflow: Option<String> = conn
      .query_row(
        "SELECT workflow_id FROM containers WHERE id = ?1",
        [parent_id],
        |row| row.get(0),
      )
      .optional()
      .map_err(|e| format!("Failed to resolve parent container: {e}"))?;
    if parent_workflow.is_none() {
      return Err("Parent container does not exist".to_string());
    }
    if parent_workflow.as_deref() != Some(workflow_id) {
      return Err("Parent container must belong to the same workflow".to_string());
    }
  }

  let mut parent_map = load_workflow_parent_map(conn, workflow_id)?;
  parent_map.insert(container_id.to_string(), parent_container_id.clone());
  let depth = nesting_depth(&parent_map, container_id)?;
  if depth > MAX_NESTING_DEPTH {
    return Err(format!(
      "Nesting depth exceeds maximum {MAX_NESTING_DEPTH} levels"
    ));
  }
  Ok(())
}

fn project_exists(conn: &Connection, project_id: &str) -> Result<bool, String> {
  let found: Option<String> = conn
    .query_row("SELECT id FROM projects WHERE id = ?1", [project_id], |row| row.get(0))
    .optional()
    .map_err(|e| format!("Failed to check project: {e}"))?;
  Ok(found.is_some())
}

fn workflow_exists(conn: &Connection, workflow_id: &str) -> Result<bool, String> {
  let found: Option<String> = conn
    .query_row("SELECT id FROM workflows WHERE id = ?1", [workflow_id], |row| row.get(0))
    .optional()
    .map_err(|e| format!("Failed to check workflow: {e}"))?;
  Ok(found.is_some())
}

fn validate_merge_target_in_workflow(
  conn: &Connection,
  workflow_id: &str,
  target_container_id: &str,
) -> Result<(), String> {
  let container_workflow: Option<String> = conn
    .query_row(
      "SELECT workflow_id FROM containers WHERE id = ?1",
      [target_container_id],
      |row| row.get(0),
    )
    .optional()
    .map_err(|e| format!("Failed to resolve merge target container: {e}"))?;
  if container_workflow.as_deref() != Some(workflow_id) {
    return Err("Merge target must be a container in the selected workflow".to_string());
  }
  Ok(())
}

fn validate_comment_target_in_workflow(
  conn: &Connection,
  workflow_id: &str,
  target_type: &str,
  target_id: &str,
) -> Result<(), String> {
  let query = if target_type == "container" {
    "SELECT workflow_id FROM containers WHERE id = ?1"
  } else {
    "SELECT workflow_id FROM connections WHERE id = ?1"
  };
  let target_workflow: Option<String> = conn
    .query_row(query, [target_id], |row| row.get(0))
    .optional()
    .map_err(|e| format!("Failed to resolve comment target: {e}"))?;
  if target_workflow.as_deref() != Some(workflow_id) {
    return Err("Comment target must belong to the selected workflow".to_string());
  }
  Ok(())
}

fn prepare_delete_challenge(
  state: &State<AppDb>,
  target_kind: &str,
  target_id: &str,
) -> Result<DeleteChallengeResponse, String> {
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  match target_kind {
    "project" => {
      if !project_exists(&conn, target_id)? {
        return Err("Project does not exist".to_string());
      }
    }
    "workflow" => {
      if !workflow_exists(&conn, target_id)? {
        return Err("Workflow does not exist".to_string());
      }
    }
    _ => return Err("Unsupported delete target".to_string()),
  }

  let mut affected_workflow_count = None;
  let mut affected_container_count = None;
  let mut affected_connection_count = None;
  if target_kind == "project" {
    let workflow_count: u64 = conn
      .query_row(
        "SELECT COUNT(*) FROM workflows WHERE project_id = ?1",
        [target_id],
        |row| row.get(0),
      )
      .map_err(|e| format!("Failed to count workflows: {e}"))?;
    let container_count: u64 = conn
      .query_row(
        "SELECT COUNT(*) FROM containers WHERE workflow_id IN (SELECT id FROM workflows WHERE project_id = ?1)",
        [target_id],
        |row| row.get(0),
      )
      .map_err(|e| format!("Failed to count containers: {e}"))?;
    let connection_count: u64 = conn
      .query_row(
        "SELECT COUNT(*) FROM connections WHERE workflow_id IN (SELECT id FROM workflows WHERE project_id = ?1)",
        [target_id],
        |row| row.get(0),
      )
      .map_err(|e| format!("Failed to count connections: {e}"))?;
    affected_workflow_count = Some(workflow_count);
    affected_container_count = Some(container_count);
    affected_connection_count = Some(connection_count);
  } else if target_kind == "workflow" {
    let container_count: u64 = conn
      .query_row(
        "SELECT COUNT(*) FROM containers WHERE workflow_id = ?1",
        [target_id],
        |row| row.get(0),
      )
      .map_err(|e| format!("Failed to count containers: {e}"))?;
    let connection_count: u64 = conn
      .query_row(
        "SELECT COUNT(*) FROM connections WHERE workflow_id = ?1",
        [target_id],
        |row| row.get(0),
      )
      .map_err(|e| format!("Failed to count connections: {e}"))?;
    affected_container_count = Some(container_count);
    affected_connection_count = Some(connection_count);
  }
  drop(conn);

  let token = Uuid::new_v4().to_string();
  let code = generate_five_digit_code();
  let expires_in_seconds = 180;
  let expires_at = now_epoch_seconds() + expires_in_seconds;

  let challenge = DeleteChallenge {
    code: code.clone(),
    target_kind: target_kind.to_string(),
    target_id: target_id.to_string(),
    expires_at,
  };
  let mut challenge_map = state
    .delete_challenges
    .lock()
    .map_err(|_| "Delete challenge lock poisoned".to_string())?;
  challenge_map.insert(token.clone(), challenge);

  Ok(DeleteChallengeResponse {
    token,
    challenge_code: code,
    expires_in_seconds,
    affected_workflow_count,
    affected_container_count,
    affected_connection_count,
  })
}

fn validate_delete_challenge(
  state: &State<AppDb>,
  target_kind: &str,
  target_id: &str,
  token: &str,
  code: &str,
) -> Result<(), String> {
  if code.len() != 5 || !code.chars().all(|c| c.is_ascii_digit()) {
    return Err("Confirmation code must be a 5-digit number".to_string());
  }
  let now = now_epoch_seconds();
  let mut challenge_map = state
    .delete_challenges
    .lock()
    .map_err(|_| "Delete challenge lock poisoned".to_string())?;
  challenge_map.retain(|_, item| item.expires_at > now);
  let challenge = challenge_map
    .remove(token)
    .ok_or_else(|| "Delete challenge expired or missing".to_string())?;
  if challenge.target_kind != target_kind || challenge.target_id != target_id {
    return Err("Delete challenge target mismatch".to_string());
  }
  if challenge.code != code {
    return Err("Incorrect confirmation code".to_string());
  }
  Ok(())
}

#[tauri::command]
fn get_app_state(state: State<AppDb>) -> Result<AppStateSnapshot, String> {
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  fetch_snapshot(&conn)
}

#[tauri::command]
fn create_project(state: State<AppDb>, name: String, description: Option<String>) -> Result<Project, String> {
  let now = now_epoch_string();
  let id = Uuid::new_v4().to_string();
  let project = Project {
    id: id.clone(),
    name: name.trim().to_string(),
    description: description.unwrap_or_default(),
    created_at: now.clone(),
    updated_at: now,
  };
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  conn
    .execute(
      "INSERT INTO projects (id, name, description, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)",
      params![
        &project.id,
        &project.name,
        &project.description,
        &project.created_at,
        &project.updated_at
      ],
    )
    .map_err(|e| format!("Failed to create project: {e}"))?;
  Ok(project)
}

#[tauri::command]
fn update_project(state: State<AppDb>, id: String, name: String, description: Option<String>) -> Result<Project, String> {
  let now = now_epoch_string();
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  conn
    .execute(
      "UPDATE projects SET name = ?2, description = ?3, updated_at = ?4 WHERE id = ?1",
      params![&id, name.trim(), description.unwrap_or_default(), now],
    )
    .map_err(|e| format!("Failed to update project: {e}"))?;
  conn
    .query_row(
      "SELECT id, name, description, created_at, updated_at FROM projects WHERE id = ?1",
      [&id],
      |row| {
        Ok(Project {
          id: row.get(0)?,
          name: row.get(1)?,
          description: row.get(2)?,
          created_at: row.get(3)?,
          updated_at: row.get(4)?,
        })
      },
    )
    .map_err(|e| format!("Failed to load updated project: {e}"))
}

#[tauri::command]
fn prepare_delete_project(state: State<AppDb>, id: String) -> Result<DeleteChallengeResponse, String> {
  prepare_delete_challenge(&state, "project", &id)
}

#[tauri::command]
fn delete_project(state: State<AppDb>, id: String, token: String, code: String) -> Result<(), String> {
  validate_delete_challenge(&state, "project", &id, &token, &code)?;
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  conn
    .execute("DELETE FROM projects WHERE id = ?1", [&id])
    .map_err(|e| format!("Failed to delete project: {e}"))?;
  Ok(())
}

#[tauri::command]
fn create_workflow(
  state: State<AppDb>,
  project_id: String,
  name: String,
  description: Option<String>,
) -> Result<Workflow, String> {
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  if !project_exists(&conn, &project_id)? {
    return Err("Project does not exist".to_string());
  }
  let now = now_epoch_string();
  let workflow = Workflow {
    id: Uuid::new_v4().to_string(),
    project_id: project_id.clone(),
    name: name.trim().to_string(),
    description: description.unwrap_or_default(),
    created_at: now.clone(),
    updated_at: now,
  };
  conn
    .execute(
      "INSERT INTO workflows (id, project_id, name, description, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
      params![
        &workflow.id,
        &workflow.project_id,
        &workflow.name,
        &workflow.description,
        &workflow.created_at,
        &workflow.updated_at
      ],
    )
    .map_err(|e| format!("Failed to create workflow: {e}"))?;
  Ok(workflow)
}

#[tauri::command]
fn update_workflow(state: State<AppDb>, id: String, name: String, description: Option<String>) -> Result<Workflow, String> {
  let now = now_epoch_string();
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  let (project_id, old_name): (String, String) = conn
    .query_row("SELECT project_id, name FROM workflows WHERE id = ?1", [&id], |row| {
      Ok((row.get(0)?, row.get(1)?))
    })
    .map_err(|e| format!("Workflow not found: {e}"))?;
  conn
    .execute(
      "UPDATE workflows SET name = ?2, description = ?3, updated_at = ?4 WHERE id = ?1",
      params![&id, name.trim(), description.unwrap_or_default(), now],
    )
    .map_err(|e| format!("Failed to update workflow: {e}"))?;
  rename_map_links(&conn, &project_id, &old_name, name.trim())?;
  conn
    .query_row(
      "SELECT id, project_id, name, description, created_at, updated_at FROM workflows WHERE id = ?1",
      [&id],
      |row| {
        Ok(Workflow {
          id: row.get(0)?,
          project_id: row.get(1)?,
          name: row.get(2)?,
          description: row.get(3)?,
          created_at: row.get(4)?,
          updated_at: row.get(5)?,
        })
      },
    )
    .map_err(|e| format!("Failed to load updated workflow: {e}"))
}

#[tauri::command]
fn prepare_delete_workflow(state: State<AppDb>, id: String) -> Result<DeleteChallengeResponse, String> {
  prepare_delete_challenge(&state, "workflow", &id)
}

#[tauri::command]
fn delete_workflow(state: State<AppDb>, id: String, token: String, code: String) -> Result<(), String> {
  validate_delete_challenge(&state, "workflow", &id, &token, &code)?;
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  conn
    .execute("DELETE FROM workflows WHERE id = ?1", [&id])
    .map_err(|e| format!("Failed to delete workflow: {e}"))?;
  Ok(())
}

#[tauri::command]
fn create_container(state: State<AppDb>, input: ContainerInput) -> Result<Container, String> {
  validate_container_type(&input.container_type)?;
  validate_color(&input.color)?;
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  if !workflow_exists(&conn, &input.workflow_id)? {
    return Err("Workflow does not exist".to_string());
  }
  let id = Uuid::new_v4().to_string();
  validate_parent_depth(&conn, &input.workflow_id, &id, &input.parent_container_id)?;

  let now = now_epoch_string();
  let next_position = if let Some(position) = input.position_index {
    position
  } else {
    conn
      .query_row(
        "SELECT COALESCE(MAX(position_index), -1) + 1 FROM containers WHERE workflow_id = ?1",
        [&input.workflow_id],
        |row| row.get(0),
      )
      .map_err(|e| format!("Failed to compute container position: {e}"))?
  };

  let metadata = input.metadata.unwrap_or_else(|| json!({}));
  conn
    .execute(
      "INSERT INTO containers (id, workflow_id, parent_container_id, title, description, container_type, color, position_index, metadata, pos_x, pos_y, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
      params![
        &id,
        &input.workflow_id,
        &input.parent_container_id,
        input.title.trim(),
        input.description.unwrap_or_default(),
        input.container_type.to_lowercase(),
        input.color.to_lowercase(),
        next_position,
        metadata.to_string(),
        input.x,
        input.y,
        now,
        now
      ],
    )
    .map_err(|e| format!("Failed to create container: {e}"))?;

  load_container(&conn, &id).map_err(|e| format!("Failed to load created container: {e}"))
}

/// Loads a single container row including the free-form position columns.
fn load_container(conn: &Connection, id: &str) -> rusqlite::Result<Container> {
  conn.query_row(
    "SELECT id, workflow_id, parent_container_id, title, description, container_type, color, position_index, metadata, pos_x, pos_y, created_at, updated_at FROM containers WHERE id = ?1",
    [id],
    |row| {
      let metadata_str: String = row.get(8)?;
      Ok(Container {
        id: row.get(0)?,
        workflow_id: row.get(1)?,
        parent_container_id: row.get(2)?,
        title: row.get(3)?,
        description: row.get(4)?,
        container_type: row.get(5)?,
        color: row.get(6)?,
        position_index: row.get(7)?,
        metadata: serde_json::from_str(&metadata_str).unwrap_or_else(|_| json!({})),
        pos_x: row.get(9)?,
        pos_y: row.get(10)?,
        created_at: row.get(11)?,
        updated_at: row.get(12)?,
      })
    },
  )
}

#[tauri::command]
fn update_container(state: State<AppDb>, input: ContainerUpdateInput) -> Result<Container, String> {
  validate_container_type(&input.container_type)?;
  validate_color(&input.color)?;
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  let workflow_id: String = conn
    .query_row("SELECT workflow_id FROM containers WHERE id = ?1", [&input.id], |row| row.get(0))
    .map_err(|e| format!("Container does not exist: {e}"))?;
  validate_parent_depth(&conn, &workflow_id, &input.id, &input.parent_container_id)?;
  let now = now_epoch_string();
  let metadata = input.metadata.unwrap_or_else(|| json!({}));
  conn
    .execute(
      "UPDATE containers
       SET parent_container_id = ?2, title = ?3, description = ?4, container_type = ?5, color = ?6, position_index = ?7, metadata = ?8, pos_x = COALESCE(?9, pos_x), pos_y = COALESCE(?10, pos_y), updated_at = ?11
       WHERE id = ?1",
      params![
        &input.id,
        &input.parent_container_id,
        input.title.trim(),
        input.description.unwrap_or_default(),
        input.container_type.to_lowercase(),
        input.color.to_lowercase(),
        input.position_index,
        metadata.to_string(),
        input.x,
        input.y,
        now
      ],
    )
    .map_err(|e| format!("Failed to update container: {e}"))?;
  load_container(&conn, &input.id).map_err(|e| format!("Failed to load updated container: {e}"))
}

#[tauri::command]
fn set_container_position(
  state: State<AppDb>,
  id: String,
  x: f64,
  y: f64,
) -> Result<Container, String> {
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  let now = now_epoch_string();
  let affected = conn
    .execute(
      "UPDATE containers SET pos_x = ?2, pos_y = ?3, updated_at = ?4 WHERE id = ?1",
      params![&id, x, y, now],
    )
    .map_err(|e| format!("Failed to set container position: {e}"))?;
  if affected == 0 {
    return Err("Container does not exist".to_string());
  }
  load_container(&conn, &id).map_err(|e| format!("Failed to load container: {e}"))
}

#[tauri::command]
fn delete_container(state: State<AppDb>, id: String) -> Result<(), String> {
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  conn
    .execute(
      "DELETE FROM comments
       WHERE target_type = 'connection'
         AND target_id IN (
           SELECT id FROM connections WHERE from_container_id = ?1 OR to_container_id = ?1
         )",
      [&id],
    )
    .map_err(|e| format!("Failed to delete related connection comments: {e}"))?;
  conn
    .execute(
      "DELETE FROM comments WHERE target_type = 'container' AND target_id = ?1",
      [&id],
    )
    .map_err(|e| format!("Failed to delete container comments: {e}"))?;
  conn
    .execute("DELETE FROM containers WHERE id = ?1", [&id])
    .map_err(|e| format!("Failed to delete container: {e}"))?;
  Ok(())
}

#[tauri::command]
fn save_container_template(state: State<AppDb>, input: ContainerTemplateInput) -> Result<ContainerTemplate, String> {
  if input.name.trim().is_empty() {
    return Err("Template name is required".to_string());
  }
  if input.title.trim().is_empty() {
    return Err("Template title is required".to_string());
  }
  validate_container_type(&input.container_type)?;
  validate_color(&input.color)?;

  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  let now = now_epoch_string();
  let created = ContainerTemplate {
    id: Uuid::new_v4().to_string(),
    name: input.name.trim().to_string(),
    title: input.title.trim().to_string(),
    description: input.description.unwrap_or_default(),
    container_type: input.container_type.trim().to_lowercase(),
    color: input.color.trim().to_lowercase(),
    metadata: input.metadata.unwrap_or_else(|| json!({})),
    created_at: now.clone(),
    updated_at: now,
  };
  conn
    .execute(
      "INSERT INTO container_templates (id, name, title, description, container_type, color, metadata, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
      params![
        &created.id,
        &created.name,
        &created.title,
        &created.description,
        &created.container_type,
        &created.color,
        created.metadata.to_string(),
        &created.created_at,
        &created.updated_at
      ],
    )
    .map_err(|e| format!("Failed to save template: {e}"))?;
  Ok(created)
}

#[tauri::command]
fn insert_container_template(state: State<AppDb>, input: InsertContainerTemplateInput) -> Result<Container, String> {
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  if !workflow_exists(&conn, &input.workflow_id)? {
    return Err("Workflow does not exist".to_string());
  }

  let template: ContainerTemplate = conn
    .query_row(
      "SELECT id, name, title, description, container_type, color, metadata, created_at, updated_at
       FROM container_templates WHERE id = ?1",
      [&input.template_id],
      |row| {
        let metadata_str: String = row.get(6)?;
        Ok(ContainerTemplate {
          id: row.get(0)?,
          name: row.get(1)?,
          title: row.get(2)?,
          description: row.get(3)?,
          container_type: row.get(4)?,
          color: row.get(5)?,
          metadata: serde_json::from_str(&metadata_str).unwrap_or_else(|_| json!({})),
          created_at: row.get(7)?,
          updated_at: row.get(8)?,
        })
      },
    )
    .map_err(|e| format!("Template not found: {e}"))?;

  let id = Uuid::new_v4().to_string();
  validate_parent_depth(&conn, &input.workflow_id, &id, &input.parent_container_id)?;
  let next_position: i64 = conn
    .query_row(
      "SELECT COALESCE(MAX(position_index), -1) + 1 FROM containers WHERE workflow_id = ?1",
      [&input.workflow_id],
      |row| row.get(0),
    )
    .map_err(|e| format!("Failed to calculate container position: {e}"))?;
  let now = now_epoch_string();
  let inserted = Container {
    id: id.clone(),
    workflow_id: input.workflow_id.clone(),
    parent_container_id: input.parent_container_id.clone(),
    title: template.title,
    description: template.description,
    container_type: template.container_type,
    color: template.color,
    position_index: next_position,
    metadata: template.metadata,
    pos_x: None,
    pos_y: None,
    created_at: now.clone(),
    updated_at: now,
  };
  conn
    .execute(
      "INSERT INTO containers (id, workflow_id, parent_container_id, title, description, container_type, color, position_index, metadata, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
      params![
        &inserted.id,
        &inserted.workflow_id,
        &inserted.parent_container_id,
        &inserted.title,
        &inserted.description,
        &inserted.container_type,
        &inserted.color,
        &inserted.position_index,
        inserted.metadata.to_string(),
        &inserted.created_at,
        &inserted.updated_at
      ],
    )
    .map_err(|e| format!("Failed to insert template container: {e}"))?;
  Ok(inserted)
}

#[tauri::command]
fn delete_container_template(state: State<AppDb>, id: String) -> Result<(), String> {
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  conn
    .execute("DELETE FROM container_templates WHERE id = ?1", [&id])
    .map_err(|e| format!("Failed to delete template: {e}"))?;
  Ok(())
}

#[tauri::command]
fn create_connection(state: State<AppDb>, input: ConnectionInput) -> Result<FlowConnection, String> {
  let normalized_control_flow = validate_control_flow(&input.control_flow_type)?;
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  if !workflow_exists(&conn, &input.workflow_id)? {
    return Err("Workflow does not exist".to_string());
  }
  for container_id in [&input.from_container_id, &input.to_container_id] {
    let belongs: Option<String> = conn
      .query_row(
        "SELECT workflow_id FROM containers WHERE id = ?1",
        [container_id],
        |row| row.get(0),
      )
      .optional()
      .map_err(|e| format!("Failed to resolve container for connection: {e}"))?;
    if belongs.as_deref() != Some(input.workflow_id.as_str()) {
      return Err("Connection endpoints must be containers in the selected workflow".to_string());
    }
  }
  let created = FlowConnection {
    id: Uuid::new_v4().to_string(),
    workflow_id: input.workflow_id,
    from_container_id: input.from_container_id,
    to_container_id: input.to_container_id,
    control_flow_type: normalized_control_flow,
    label: input.label.filter(|s| !s.trim().is_empty()),
  };
  conn
    .execute(
      "INSERT INTO connections (id, workflow_id, from_container_id, to_container_id, control_flow_type, label)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
      params![
        &created.id,
        &created.workflow_id,
        &created.from_container_id,
        &created.to_container_id,
        &created.control_flow_type,
        &created.label
      ],
    )
    .map_err(|e| format!("Failed to create connection: {e}"))?;
  Ok(created)
}

#[tauri::command]
fn update_connection(state: State<AppDb>, input: ConnectionUpdateInput) -> Result<FlowConnection, String> {
  let normalized_control_flow = validate_control_flow(&input.control_flow_type)?;
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  let workflow_id: String = conn
    .query_row("SELECT workflow_id FROM connections WHERE id = ?1", [&input.id], |row| row.get(0))
    .map_err(|e| format!("Connection does not exist: {e}"))?;
  for container_id in [&input.from_container_id, &input.to_container_id] {
    let belongs: Option<String> = conn
      .query_row(
        "SELECT workflow_id FROM containers WHERE id = ?1",
        [container_id],
        |row| row.get(0),
      )
      .optional()
      .map_err(|e| format!("Failed to resolve container for connection: {e}"))?;
    if belongs.as_deref() != Some(workflow_id.as_str()) {
      return Err("Connection endpoints must be containers in the same workflow".to_string());
    }
  }
  conn
    .execute(
      "UPDATE connections
       SET from_container_id = ?2, to_container_id = ?3, control_flow_type = ?4, label = ?5
       WHERE id = ?1",
      params![
        &input.id,
        &input.from_container_id,
        &input.to_container_id,
        normalized_control_flow,
        input.label.filter(|s| !s.trim().is_empty())
      ],
    )
    .map_err(|e| format!("Failed to update connection: {e}"))?;
  conn
    .query_row(
      "SELECT id, workflow_id, from_container_id, to_container_id, control_flow_type, label FROM connections WHERE id = ?1",
      [&input.id],
      |row| {
        Ok(FlowConnection {
          id: row.get(0)?,
          workflow_id: row.get(1)?,
          from_container_id: row.get(2)?,
          to_container_id: row.get(3)?,
          control_flow_type: row.get(4)?,
          label: row.get(5)?,
        })
      },
    )
    .map_err(|e| format!("Failed to load updated connection: {e}"))
}

#[tauri::command]
fn delete_connection(state: State<AppDb>, id: String) -> Result<(), String> {
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  conn
    .execute(
      "DELETE FROM comments WHERE target_type = 'connection' AND target_id = ?1",
      [&id],
    )
    .map_err(|e| format!("Failed to delete connection comments: {e}"))?;
  conn
    .execute("DELETE FROM connections WHERE id = ?1", [&id])
    .map_err(|e| format!("Failed to delete connection: {e}"))?;
  Ok(())
}

#[tauri::command]
fn create_merge_node(state: State<AppDb>, input: MergeNodeInput) -> Result<MergeNode, String> {
  let normalized_logic = validate_merge_logic(&input.merge_logic_type)?;
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  if !workflow_exists(&conn, &input.workflow_id)? {
    return Err("Workflow does not exist".to_string());
  }
  validate_merge_target_in_workflow(&conn, &input.workflow_id, &input.target_container_id)?;
  let now = now_epoch_string();
  let created = MergeNode {
    id: Uuid::new_v4().to_string(),
    workflow_id: input.workflow_id,
    target_container_id: input.target_container_id,
    merge_logic_type: normalized_logic,
    label: input.label.filter(|s| !s.trim().is_empty()),
    created_at: now.clone(),
    updated_at: now,
  };
  conn
    .execute(
      "INSERT INTO merge_nodes (id, workflow_id, target_container_id, merge_logic_type, label, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
      params![
        &created.id,
        &created.workflow_id,
        &created.target_container_id,
        &created.merge_logic_type,
        &created.label,
        &created.created_at,
        &created.updated_at
      ],
    )
    .map_err(|e| format!("Failed to create merge node: {e}"))?;
  Ok(created)
}

#[tauri::command]
fn update_merge_node(state: State<AppDb>, input: MergeNodeUpdateInput) -> Result<MergeNode, String> {
  let normalized_logic = validate_merge_logic(&input.merge_logic_type)?;
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  let workflow_id: String = conn
    .query_row("SELECT workflow_id FROM merge_nodes WHERE id = ?1", [&input.id], |row| row.get(0))
    .map_err(|e| format!("Merge node does not exist: {e}"))?;
  validate_merge_target_in_workflow(&conn, &workflow_id, &input.target_container_id)?;
  let now = now_epoch_string();
  conn
    .execute(
      "UPDATE merge_nodes
       SET target_container_id = ?2, merge_logic_type = ?3, label = ?4, updated_at = ?5
       WHERE id = ?1",
      params![
        &input.id,
        &input.target_container_id,
        normalized_logic,
        input.label.filter(|s| !s.trim().is_empty()),
        now
      ],
    )
    .map_err(|e| format!("Failed to update merge node: {e}"))?;
  conn
    .query_row(
      "SELECT id, workflow_id, target_container_id, merge_logic_type, label, created_at, updated_at
       FROM merge_nodes WHERE id = ?1",
      [&input.id],
      |row| {
        Ok(MergeNode {
          id: row.get(0)?,
          workflow_id: row.get(1)?,
          target_container_id: row.get(2)?,
          merge_logic_type: row.get(3)?,
          label: row.get(4)?,
          created_at: row.get(5)?,
          updated_at: row.get(6)?,
        })
      },
    )
    .map_err(|e| format!("Failed to load updated merge node: {e}"))
}

#[tauri::command]
fn delete_merge_node(state: State<AppDb>, id: String) -> Result<(), String> {
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  conn
    .execute("DELETE FROM merge_nodes WHERE id = ?1", [&id])
    .map_err(|e| format!("Failed to delete merge node: {e}"))?;
  Ok(())
}

#[tauri::command]
fn create_comment(state: State<AppDb>, input: CommentInput) -> Result<FlowComment, String> {
  if input.body.trim().is_empty() {
    return Err("Comment body is required".to_string());
  }
  let target_type = validate_comment_target_type(&input.target_type)?;
  let status = validate_comment_status(input.status.as_deref().unwrap_or("open"))?;
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  if !workflow_exists(&conn, &input.workflow_id)? {
    return Err("Workflow does not exist".to_string());
  }
  validate_comment_target_in_workflow(&conn, &input.workflow_id, &target_type, &input.target_id)?;

  if let Some(parent_comment_id) = &input.parent_comment_id {
    let parent: Option<(String, String, String)> = conn
      .query_row(
        "SELECT workflow_id, target_type, target_id FROM comments WHERE id = ?1",
        [parent_comment_id],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
      )
      .optional()
      .map_err(|e| format!("Failed to resolve parent comment: {e}"))?;
    if let Some((parent_workflow_id, parent_target_type, parent_target_id)) = parent {
      if parent_workflow_id != input.workflow_id || parent_target_type != target_type || parent_target_id != input.target_id {
        return Err("Reply must target the same workflow element as parent comment".to_string());
      }
    } else {
      return Err("Parent comment does not exist".to_string());
    }
  }

  let now = now_epoch_string();
  let created = FlowComment {
    id: Uuid::new_v4().to_string(),
    workflow_id: input.workflow_id,
    target_type,
    target_id: input.target_id,
    author: input.author.unwrap_or_else(|| "Local User".to_string()).trim().to_string(),
    source: input.source.unwrap_or_else(|| "manual".to_string()).trim().to_string(),
    body: input.body.trim().to_string(),
    status,
    parent_comment_id: input.parent_comment_id,
    created_at: now.clone(),
    updated_at: now,
  };
  conn
    .execute(
      "INSERT INTO comments (id, workflow_id, target_type, target_id, author, source, body, status, parent_comment_id, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
      params![
        &created.id,
        &created.workflow_id,
        &created.target_type,
        &created.target_id,
        &created.author,
        &created.source,
        &created.body,
        &created.status,
        &created.parent_comment_id,
        &created.created_at,
        &created.updated_at
      ],
    )
    .map_err(|e| format!("Failed to create comment: {e}"))?;
  Ok(created)
}

#[tauri::command]
fn update_comment(state: State<AppDb>, input: CommentUpdateInput) -> Result<FlowComment, String> {
  if input.body.trim().is_empty() {
    return Err("Comment body is required".to_string());
  }
  let status = validate_comment_status(&input.status)?;
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  conn
    .query_row(
      "SELECT id FROM comments WHERE id = ?1",
      [&input.id],
      |row| row.get::<_, String>(0),
    )
    .map_err(|e| format!("Comment does not exist: {e}"))?;

  let now = now_epoch_string();
  let author = input.author.unwrap_or_else(|| "Local User".to_string()).trim().to_string();
  let source = input.source.unwrap_or_else(|| "manual".to_string()).trim().to_string();
  conn
    .execute(
      "UPDATE comments
       SET author = ?2, source = ?3, body = ?4, status = ?5, updated_at = ?6
       WHERE id = ?1",
      params![&input.id, author, source, input.body.trim(), status, now],
    )
    .map_err(|e| format!("Failed to update comment: {e}"))?;
  conn
    .query_row(
      "SELECT id, workflow_id, target_type, target_id, author, source, body, status, parent_comment_id, created_at, updated_at FROM comments WHERE id = ?1",
      [&input.id],
      |row| {
        Ok(FlowComment {
          id: row.get(0)?,
          workflow_id: row.get(1)?,
          target_type: row.get(2)?,
          target_id: row.get(3)?,
          author: row.get(4)?,
          source: row.get(5)?,
          body: row.get(6)?,
          status: row.get(7)?,
          parent_comment_id: row.get(8)?,
          created_at: row.get(9)?,
          updated_at: row.get(10)?,
        })
      },
    )
    .map_err(|e| format!("Failed to load updated comment: {e}"))
}

#[tauri::command]
fn delete_comment(state: State<AppDb>, id: String) -> Result<(), String> {
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  conn
    .execute("DELETE FROM comments WHERE id = ?1", [&id])
    .map_err(|e| format!("Failed to delete comment: {e}"))?;
  Ok(())
}

fn build_workflow_export(conn: &Connection, workflow_id: &str) -> Result<WorkflowExport, String> {
  let workflow: Workflow = conn
    .query_row(
      "SELECT id, project_id, name, description, created_at, updated_at FROM workflows WHERE id = ?1",
      [workflow_id],
      |row| {
        Ok(Workflow {
          id: row.get(0)?,
          project_id: row.get(1)?,
          name: row.get(2)?,
          description: row.get(3)?,
          created_at: row.get(4)?,
          updated_at: row.get(5)?,
        })
      },
    )
    .map_err(|e| format!("Workflow not found: {e}"))?;

  let containers = fetch_containers(conn)?
    .into_iter()
    .filter(|c| c.workflow_id == workflow.id)
    .collect::<Vec<_>>();
  let connections = fetch_connections(conn)?
    .into_iter()
    .filter(|c| c.workflow_id == workflow.id)
    .collect::<Vec<_>>();
  let merge_nodes = fetch_merge_nodes(conn)?
    .into_iter()
    .filter(|node| node.workflow_id == workflow.id)
    .collect::<Vec<_>>();

  let exported_containers = containers
    .iter()
    .map(|container| ParsedContainer {
      id: container.id.clone(),
      title: container.title.clone(),
      description: container.description.clone(),
      container_type: container.container_type.clone(),
      color: container.color.clone(),
      parent_id: container.parent_container_id.clone(),
      position_index: Some(container.position_index),
      x: container.pos_x,
      y: container.pos_y,
      metadata: container.metadata.clone(),
    })
    .collect::<Vec<_>>();

  let exported_connections = connections
    .into_iter()
    .map(|connection| ParsedConnection {
      id: Some(connection.id),
      from: connection.from_container_id,
      to: connection.to_container_id,
      control_flow_type: connection.control_flow_type,
      label: connection.label,
    })
    .collect::<Vec<_>>();

  let exported_merge_nodes = merge_nodes
    .into_iter()
    .map(|merge_node| ParsedMergeNode {
      target: merge_node.target_container_id,
      merge_logic_type: merge_node.merge_logic_type,
      label: merge_node.label,
    })
    .collect::<Vec<_>>();

  Ok(WorkflowExport {
    name: workflow.name,
    description: workflow.description,
    containers: exported_containers,
    connections: exported_connections,
    merge_nodes: exported_merge_nodes,
  })
}

#[tauri::command]
fn export_workflow_json(state: State<AppDb>, workflow_id: String) -> Result<String, String> {
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  let export = build_workflow_export(&conn, &workflow_id)?;
  serde_json::to_string_pretty(&export).map_err(|e| format!("Failed to serialize workflow: {e}"))
}

/// Validates a deserialized workflow export before writing it to the database:
/// non-empty containers, allowed enums, unique ids, referential integrity, and
/// nesting depth. This replaces the validation that the old text parser performed.
fn validate_workflow_export(export: &WorkflowExport) -> Result<(), String> {
  if export.containers.is_empty() {
    return Err("Workflow JSON must contain at least one container".to_string());
  }
  let mut seen_ids: HashSet<String> = HashSet::new();
  for container in &export.containers {
    validate_container_type(&container.container_type.to_lowercase())?;
    validate_color(&container.color.to_lowercase())?;
    if !seen_ids.insert(container.id.clone()) {
      return Err(format!("Duplicate container id found: {}", container.id));
    }
  }
  for container in &export.containers {
    if let Some(parent_id) = &container.parent_id {
      if !seen_ids.contains(parent_id) {
        return Err(format!("Parent container '{parent_id}' does not exist"));
      }
    }
  }
  for connection in &export.connections {
    validate_control_flow(&connection.control_flow_type)?;
    if !seen_ids.contains(&connection.from) {
      return Err(format!("Connection 'from' references unknown container: {}", connection.from));
    }
    if !seen_ids.contains(&connection.to) {
      return Err(format!("Connection 'to' references unknown container: {}", connection.to));
    }
  }
  for merge_node in &export.merge_nodes {
    validate_merge_logic(&merge_node.merge_logic_type)?;
    if !seen_ids.contains(&merge_node.target) {
      return Err(format!("Merge node target references unknown container: {}", merge_node.target));
    }
  }

  let parent_map = export
    .containers
    .iter()
    .map(|container| (container.id.clone(), container.parent_id.clone()))
    .collect::<HashMap<_, _>>();
  for container in &export.containers {
    let depth = nesting_depth(&parent_map, &container.id)?;
    if depth > MAX_NESTING_DEPTH {
      return Err(format!(
        "Container '{}' exceeds nesting depth of {MAX_NESTING_DEPTH}",
        container.id
      ));
    }
  }
  Ok(())
}

#[tauri::command]
fn import_workflow_json(
  state: State<AppDb>,
  project_id: String,
  text: String,
  replace_workflow_id: Option<String>,
) -> Result<ImportWorkflowResult, String> {
  let mut conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  import_workflow(&mut conn, &project_id, &text, replace_workflow_id.as_deref())
}

/// Keeps the id of a step or connection that comes back (after an AI edit or an undo), so the
/// open form and older undo steps still find it. Anything else gets a new id.
fn keep_or_create_id(conn: &Connection, table: &str, id: Option<&str>) -> Result<String, String> {
  if let Some(id) = id.filter(|id| Uuid::parse_str(id).is_ok()) {
    let used: bool = conn
      .query_row(&format!("SELECT EXISTS(SELECT 1 FROM {table} WHERE id = ?1)"), [id], |row| row.get(0))
      .map_err(|e| format!("Failed to look up an id in {table}: {e}"))?;
    if !used {
      return Ok(id.to_string());
    }
  }
  Ok(Uuid::new_v4().to_string())
}

/// Steps name the map they open, so a new map name has to reach those steps too.
fn rename_map_links(conn: &Connection, project_id: &str, old_name: &str, new_name: &str) -> Result<(), String> {
  let same = |a: &str, b: &str| a.trim().to_lowercase() == b.trim().to_lowercase();
  if old_name == new_name {
    return Ok(());
  }
  let other_names = {
    let mut stmt = conn
      .prepare("SELECT name FROM workflows WHERE project_id = ?1")
      .map_err(|e| format!("Failed to prepare map names query: {e}"))?;
    let rows = stmt
      .query_map([project_id], |row| row.get::<_, String>(0))
      .map_err(|e| format!("Failed to fetch map names: {e}"))?;
    rows
      .collect::<Result<Vec<_>, _>>()
      .map_err(|e| format!("Failed to decode map names: {e}"))?
  };
  // Another map still has the old name, so the links may be meant for that one.
  if other_names.iter().any(|name| same(name, old_name)) {
    return Ok(());
  }
  let steps = {
    let mut stmt = conn
      .prepare(
        "SELECT containers.id, containers.metadata FROM containers
         JOIN workflows ON workflows.id = containers.workflow_id
         WHERE workflows.project_id = ?1 AND containers.metadata LIKE '%opensMap%'",
      )
      .map_err(|e| format!("Failed to prepare map links query: {e}"))?;
    let rows = stmt
      .query_map([project_id], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))
      .map_err(|e| format!("Failed to fetch map links: {e}"))?;
    rows
      .collect::<Result<Vec<_>, _>>()
      .map_err(|e| format!("Failed to decode map links: {e}"))?
  };
  for (id, metadata) in steps {
    let Ok(mut metadata) = serde_json::from_str::<Value>(&metadata) else {
      continue;
    };
    if metadata["opensMap"].as_str().is_some_and(|name| same(name, old_name)) {
      metadata["opensMap"] = json!(new_name);
      conn
        .execute("UPDATE containers SET metadata = ?2 WHERE id = ?1", params![id, metadata.to_string()])
        .map_err(|e| format!("Failed to update a link to the renamed map: {e}"))?;
    }
  }
  Ok(())
}

/// Removes everything drawn in a workflow but keeps the workflow itself, so links
/// from other workflows to it stay valid.
fn clear_workflow_contents(conn: &Connection, workflow_id: &str) -> Result<(), String> {
  for table in [
    "comments",
    "merge_nodes",
    "connections",
    "containers",
  ] {
    conn
      .execute(&format!("DELETE FROM {table} WHERE workflow_id = ?1"), [workflow_id])
      .map_err(|e| format!("Failed to clear {table} before replacing the workflow: {e}"))?;
  }
  Ok(())
}

/// Creates a new workflow from JSON, or replaces the contents of an existing one.
/// Everything happens in one transaction: a failed import changes nothing.
fn import_workflow(
  conn: &mut Connection,
  project_id: &str,
  text: &str,
  replace_workflow_id: Option<&str>,
) -> Result<ImportWorkflowResult, String> {
  let parsed: WorkflowExport =
    serde_json::from_str(text).map_err(|e| format!("Invalid workflow JSON: {e}"))?;
  validate_workflow_export(&parsed)?;
  if !project_exists(conn, project_id)? {
    return Err("Target project does not exist".to_string());
  }

  let tx = conn
    .transaction()
    .map_err(|e| format!("Failed to start import transaction: {e}"))?;
  let now = now_epoch_string();
  let mut workflow = Workflow {
    id: Uuid::new_v4().to_string(),
    project_id: project_id.to_string(),
    name: parsed.name,
    description: parsed.description,
    created_at: now.clone(),
    updated_at: now,
  };
  if let Some(existing_id) = replace_workflow_id {
    workflow.id = existing_id.to_string();
    let (old_name, created_at): (String, String) = tx
      .query_row(
        "SELECT name, created_at FROM workflows WHERE id = ?1 AND project_id = ?2",
        params![existing_id, project_id],
        |row| Ok((row.get(0)?, row.get(1)?)),
      )
      .map_err(|e| format!("The workflow to replace was not found in this project: {e}"))?;
    workflow.created_at = created_at;
    clear_workflow_contents(&tx, existing_id)?;
    tx.execute(
      "UPDATE workflows SET name = ?2, description = ?3, updated_at = ?4 WHERE id = ?1",
      params![&workflow.id, &workflow.name, &workflow.description, &workflow.updated_at],
    )
    .map_err(|e| format!("Failed to update replaced workflow: {e}"))?;
    rename_map_links(&tx, project_id, &old_name, &workflow.name)?;
  } else {
    tx.execute(
      "INSERT INTO workflows (id, project_id, name, description, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
      params![
        &workflow.id,
        &workflow.project_id,
        &workflow.name,
        &workflow.description,
        &workflow.created_at,
        &workflow.updated_at
      ],
    )
    .map_err(|e| format!("Failed to insert imported workflow: {e}"))?;
  }

  let mut imported_id_map: HashMap<String, String> = HashMap::new();
  for (index, container) in parsed.containers.iter().enumerate() {
    imported_id_map.insert(container.id.clone(), keep_or_create_id(&tx, "containers", Some(&container.id))?);
    let position_index = container.position_index.unwrap_or(index as i64);
    tx.execute(
      "INSERT INTO containers (id, workflow_id, parent_container_id, title, description, container_type, color, position_index, metadata, pos_x, pos_y, created_at, updated_at)
       VALUES (?1, ?2, NULL, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
      params![
        imported_id_map.get(&container.id),
        &workflow.id,
        container.title,
        container.description,
        container.container_type.to_lowercase(),
        container.color.to_lowercase(),
        position_index,
        container.metadata.to_string(),
        container.x,
        container.y,
        &workflow.created_at,
        &workflow.updated_at
      ],
    )
    .map_err(|e| format!("Failed to insert imported container: {e}"))?;
  }

  for container in &parsed.containers {
    if let Some(parent_id) = &container.parent_id {
      tx.execute(
        "UPDATE containers SET parent_container_id = ?2 WHERE id = ?1",
        params![
          imported_id_map.get(&container.id),
          imported_id_map.get(parent_id)
        ],
      )
      .map_err(|e| format!("Failed to set imported container parent: {e}"))?;
    }
  }

  for connection in &parsed.connections {
    tx.execute(
      "INSERT INTO connections (id, workflow_id, from_container_id, to_container_id, control_flow_type, label)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
      params![
        keep_or_create_id(&tx, "connections", connection.id.as_deref())?,
        &workflow.id,
        imported_id_map.get(&connection.from),
        imported_id_map.get(&connection.to),
        connection.control_flow_type,
        connection.label
      ],
    )
    .map_err(|e| format!("Failed to insert imported connection: {e}"))?;
  }
  for merge_node in &parsed.merge_nodes {
    tx.execute(
      "INSERT INTO merge_nodes (id, workflow_id, target_container_id, merge_logic_type, label, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
      params![
        Uuid::new_v4().to_string(),
        &workflow.id,
        imported_id_map.get(&merge_node.target),
        merge_node.merge_logic_type,
        merge_node.label,
        &workflow.created_at,
        &workflow.updated_at
      ],
    )
    .map_err(|e| format!("Failed to insert imported merge node: {e}"))?;
  }

  tx.commit()
    .map_err(|e| format!("Failed to commit import: {e}"))?;

  Ok(ImportWorkflowResult {
    workflow,
    imported_container_count: parsed.containers.len(),
    imported_connection_count: parsed.connections.len(),
  })
}

const MAX_MAP_FILE_BYTES: u64 = 5 * 1024 * 1024;

/// Maps are read from and written to JSON files only, whatever path the screen asks for.
fn check_map_path(path: &str) -> Result<&Path, String> {
  let path = Path::new(path);
  let is_json = path.extension().is_some_and(|extension| extension.eq_ignore_ascii_case("json"));
  if !path.is_absolute() || !is_json {
    return Err("Choose a .json file.".to_string());
  }
  Ok(path)
}

fn file_stamp(path: &Path) -> Result<Option<String>, String> {
  let info = match fs::metadata(path) {
    Ok(info) => info,
    Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
    Err(error) => return Err(format!("Could not open the file: {error}")),
  };
  if info.len() > MAX_MAP_FILE_BYTES {
    return Err("The file is too large to be a map.".to_string());
  }
  let modified = info
    .modified()
    .ok()
    .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
    .map_or(0, |time| time.as_nanos());
  Ok(Some(format!("{modified}-{}", info.len())))
}

/// Gives the file's text, or nothing when it is still the version with the known stamp.
#[tauri::command(async)]
fn read_map_file(path: String, known_stamp: Option<String>) -> Result<Option<MapFile>, String> {
  let path = check_map_path(&path)?;
  let stamp = file_stamp(path)?.ok_or("The file was not found.")?;
  if known_stamp.as_deref() == Some(stamp.as_str()) {
    return Ok(None);
  }
  let text = fs::read_to_string(path).map_err(|e| format!("Could not read the file: {e}"))?;
  Ok(Some(MapFile { text, stamp }))
}

/// Writes the file and gives its new stamp. With a known stamp it refuses to overwrite newer
/// content: it then gives nothing back, and the caller has to read the file first.
#[tauri::command(async)]
fn write_map_file(path: String, text: String, known_stamp: Option<String>) -> Result<Option<String>, String> {
  let path = check_map_path(&path)?;
  if known_stamp.is_some() && file_stamp(path)? != known_stamp {
    return Ok(None);
  }
  fs::write(path, text).map_err(|e| format!("Could not write the file: {e}"))?;
  file_stamp(path)
}

/// Lets the user choose a map file: an existing one, or a new one when a name is suggested.
#[tauri::command(async)]
fn choose_map_file(window: tauri::WebviewWindow, new_file_name: Option<String>) -> Result<Option<String>, String> {
  let dialog = window.dialog().file().set_parent(&window).add_filter("Map (JSON)", &["json"]);
  let chosen = match new_file_name {
    Some(name) => dialog.set_file_name(name).blocking_save_file(),
    None => dialog.blocking_pick_file(),
  };
  chosen
    .map(|file| {
      let mut path = file.into_path().map_err(|e| format!("Could not use this file: {e}"))?;
      if path.extension().is_none() {
        path.set_extension("json");
      }
      Ok(path.to_string_lossy().into_owned())
    })
    .transpose()
}

/// Remembers (or with no path forgets) the file a map is kept in step with.
#[tauri::command]
fn set_workflow_file(
  state: State<AppDb>,
  workflow_id: String,
  path: Option<String>,
  synced: Option<String>,
) -> Result<(), String> {
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  save_workflow_file(&conn, &workflow_id, path.as_deref(), &synced.unwrap_or_default())
}

fn save_workflow_file(conn: &Connection, workflow_id: &str, path: Option<&str>, synced: &str) -> Result<(), String> {
  let result = match path {
    Some(path) => {
      check_map_path(path)?;
      conn.execute(
        "INSERT INTO workflow_files (workflow_id, path, synced) VALUES (?1, ?2, ?3)
         ON CONFLICT(workflow_id) DO UPDATE SET path = excluded.path, synced = excluded.synced",
        params![workflow_id, path, synced],
      )
    }
    None => conn.execute("DELETE FROM workflow_files WHERE workflow_id = ?1", [workflow_id]),
  };
  result.map(|_| ()).map_err(|e| format!("Failed to save the link to the file: {e}"))
}

#[tauri::command]
fn reuse_workflow(state: State<AppDb>, input: ReuseWorkflowInput) -> Result<Workflow, String> {
  let mut conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  if !project_exists(&conn, &input.source_project_id)? {
    return Err("Source project does not exist".to_string());
  }
  if !project_exists(&conn, &input.target_project_id)? {
    return Err("Target project does not exist".to_string());
  }
  let source_workflow: Workflow = conn
    .query_row(
      "SELECT id, project_id, name, description, created_at, updated_at FROM workflows WHERE id = ?1 AND project_id = ?2",
      params![input.source_workflow_id, input.source_project_id],
      |row| {
        Ok(Workflow {
          id: row.get(0)?,
          project_id: row.get(1)?,
          name: row.get(2)?,
          description: row.get(3)?,
          created_at: row.get(4)?,
          updated_at: row.get(5)?,
        })
      },
    )
    .map_err(|e| format!("Source workflow not found: {e}"))?;

  let mut container_stmt = conn
    .prepare(
      "SELECT id, parent_container_id, title, description, container_type, color, position_index, metadata
       FROM containers WHERE workflow_id = ?1 ORDER BY position_index ASC",
    )
    .map_err(|e| format!("Failed to prepare source containers query: {e}"))?;
  let source_containers = container_stmt
    .query_map([&source_workflow.id], |row| {
      Ok((
        row.get::<_, String>(0)?,
        row.get::<_, Option<String>>(1)?,
        row.get::<_, String>(2)?,
        row.get::<_, String>(3)?,
        row.get::<_, String>(4)?,
        row.get::<_, String>(5)?,
        row.get::<_, i64>(6)?,
        row.get::<_, String>(7)?,
      ))
    })
    .map_err(|e| format!("Failed to fetch source containers: {e}"))?
    .collect::<Result<Vec<_>, _>>()
    .map_err(|e| format!("Failed to decode source containers: {e}"))?;

  let mut connection_stmt = conn
    .prepare(
      "SELECT id, from_container_id, to_container_id, control_flow_type, label
       FROM connections WHERE workflow_id = ?1",
    )
    .map_err(|e| format!("Failed to prepare source connections query: {e}"))?;
  let source_connections = connection_stmt
    .query_map([&source_workflow.id], |row| {
      Ok((
        row.get::<_, String>(0)?,
        row.get::<_, String>(1)?,
        row.get::<_, String>(2)?,
        row.get::<_, String>(3)?,
        row.get::<_, Option<String>>(4)?,
      ))
    })
    .map_err(|e| format!("Failed to fetch source connections: {e}"))?
    .collect::<Result<Vec<_>, _>>()
    .map_err(|e| format!("Failed to decode source connections: {e}"))?;

  let mut merge_node_stmt = conn
    .prepare(
      "SELECT target_container_id, merge_logic_type, label
       FROM merge_nodes WHERE workflow_id = ?1",
    )
    .map_err(|e| format!("Failed to prepare source merge nodes query: {e}"))?;
  let source_merge_nodes = merge_node_stmt
    .query_map([&source_workflow.id], |row| {
      Ok((
        row.get::<_, String>(0)?,
        row.get::<_, String>(1)?,
        row.get::<_, Option<String>>(2)?,
      ))
    })
    .map_err(|e| format!("Failed to fetch source merge nodes: {e}"))?
    .collect::<Result<Vec<_>, _>>()
    .map_err(|e| format!("Failed to decode source merge nodes: {e}"))?;

  drop(container_stmt);
  drop(connection_stmt);
  drop(merge_node_stmt);

  let tx = conn
    .transaction()
    .map_err(|e| format!("Failed to start reuse transaction: {e}"))?;
  let now = now_epoch_string();
  let target_workflow = Workflow {
    id: Uuid::new_v4().to_string(),
    project_id: input.target_project_id.clone(),
    name: input
      .new_workflow_name
      .filter(|name| !name.trim().is_empty())
      .unwrap_or_else(|| format!("{} (Imported)", source_workflow.name)),
    description: source_workflow.description,
    created_at: now.clone(),
    updated_at: now.clone(),
  };
  tx.execute(
    "INSERT INTO workflows (id, project_id, name, description, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
    params![
      &target_workflow.id,
      &target_workflow.project_id,
      &target_workflow.name,
      &target_workflow.description,
      &target_workflow.created_at,
      &target_workflow.updated_at
    ],
  )
  .map_err(|e| format!("Failed to create target workflow: {e}"))?;

  let mut id_map: HashMap<String, String> = HashMap::new();
  for (source_id, _, _, _, _, _, _, _) in &source_containers {
    id_map.insert(source_id.clone(), Uuid::new_v4().to_string());
  }

  for (source_id, parent_id, title, description, container_type, color, position_index, metadata) in &source_containers {
    let mapped_parent = parent_id.as_ref().and_then(|id| id_map.get(id)).cloned();
    tx.execute(
      "INSERT INTO containers (id, workflow_id, parent_container_id, title, description, container_type, color, position_index, metadata, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
      params![
        id_map.get(source_id),
        &target_workflow.id,
        mapped_parent,
        title,
        description,
        container_type,
        color,
        position_index,
        metadata,
        now,
        now
      ],
    )
    .map_err(|e| format!("Failed to copy container: {e}"))?;
  }

  for (_, from_id, to_id, control_flow_type, label) in &source_connections {
    tx.execute(
      "INSERT INTO connections (id, workflow_id, from_container_id, to_container_id, control_flow_type, label)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
      params![
        Uuid::new_v4().to_string(),
        &target_workflow.id,
        id_map.get(from_id),
        id_map.get(to_id),
        control_flow_type,
        label
      ],
    )
    .map_err(|e| format!("Failed to copy connection: {e}"))?;
  }
  for (target_id, merge_logic_type, label) in &source_merge_nodes {
    tx.execute(
      "INSERT INTO merge_nodes (id, workflow_id, target_container_id, merge_logic_type, label, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
      params![
        Uuid::new_v4().to_string(),
        &target_workflow.id,
        id_map.get(target_id),
        merge_logic_type,
        label,
        now,
        now
      ],
    )
    .map_err(|e| format!("Failed to copy merge node: {e}"))?;
  }

  tx.execute(
    "INSERT INTO import_sources (id, source_project_id, target_project_id, imported_at, notes)
     VALUES (?1, ?2, ?3, ?4, ?5)",
    params![
      Uuid::new_v4().to_string(),
      input.source_project_id,
      input.target_project_id,
      now,
      input.notes
    ],
  )
  .map_err(|e| format!("Failed to record import source: {e}"))?;
  tx.commit()
    .map_err(|e| format!("Failed to commit reused workflow: {e}"))?;
  Ok(target_workflow)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_dialog::init())
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      let conn = open_database(app)?;
      app.manage(AppDb {
        conn: Mutex::new(conn),
        delete_challenges: Mutex::new(HashMap::new()),
      });
      Ok(())
    })
    .invoke_handler(tauri::generate_handler![
      get_app_state,
      create_project,
      update_project,
      prepare_delete_project,
      delete_project,
      create_workflow,
      update_workflow,
      prepare_delete_workflow,
      delete_workflow,
      create_container,
      update_container,
      set_container_position,
      delete_container,
      save_container_template,
      insert_container_template,
      delete_container_template,
      create_connection,
      update_connection,
      delete_connection,
      create_merge_node,
      update_merge_node,
      delete_merge_node,
      create_comment,
      update_comment,
      delete_comment,
      export_workflow_json,
      import_workflow_json,
      reuse_workflow,
      read_map_file,
      write_map_file,
      choose_map_file,
      set_workflow_file
    ])
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}

#[cfg(test)]
mod import_tests {
  use super::*;

  fn database() -> Connection {
    let conn = Connection::open_in_memory().unwrap();
    init_schema(&conn).unwrap();
    conn
      .execute_batch(
        "INSERT INTO projects VALUES ('p1', 'One', '', '0', '0');
         INSERT INTO projects VALUES ('p2', 'Two', '', '0', '0');",
      )
      .unwrap();
    conn
  }

  fn map(name: &str, step: &str) -> String {
    json!({
      "name": name,
      "containers": [
        { "id": "start", "title": "START", "containerType": "step", "color": "green", "x": 1.0, "y": 2.0 },
        { "id": "a", "title": step, "containerType": "external", "color": "orange",
          "metadata": { "source": "bill.ts" } }
      ],
      "connections": [
        { "from": "start", "to": "a", "controlFlowType": "THEN" },
        { "from": "a", "to": "a", "controlFlowType": "LOOP", "label": "retry" }
      ]
    })
    .to_string()
  }

  fn count(conn: &Connection, table: &str) -> i64 {
    conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| row.get(0)).unwrap()
  }

  #[test]
  fn import_without_replace_adds_a_workflow() {
    let mut conn = database();
    let first = import_workflow(&mut conn, "p1", &map("A", "Save"), None).unwrap();
    let second = import_workflow(&mut conn, "p1", &map("A", "Save"), None).unwrap();
    assert_ne!(first.workflow.id, second.workflow.id);
    assert_eq!((count(&conn, "workflows"), count(&conn, "containers"), count(&conn, "connections")), (2, 4, 4));
  }

  #[test]
  fn replace_swaps_only_the_chosen_workflow_and_can_be_reverted() {
    let mut conn = database();
    let other = import_workflow(&mut conn, "p1", &map("Other", "Keep me"), None).unwrap();
    let target = import_workflow(&mut conn, "p1", &map("Old", "Old step"), None).unwrap();
    let before = serde_json::to_string(&build_workflow_export(&conn, &target.workflow.id).unwrap()).unwrap();

    let replaced = import_workflow(&mut conn, "p1", &map("New", "New step"), Some(&target.workflow.id)).unwrap();
    assert_eq!(replaced.workflow.id, target.workflow.id);
    let after = build_workflow_export(&conn, &target.workflow.id).unwrap();
    assert_eq!(after.name, "New");
    assert!(after.containers.iter().any(|c| c.title == "New step" && c.metadata["source"] == "bill.ts"));
    assert_eq!((after.containers.len(), after.connections.len()), (2, 2));
    assert!(build_workflow_export(&conn, &other.workflow.id).unwrap().containers.iter().any(|c| c.title == "Keep me"));

    import_workflow(&mut conn, "p1", &before, Some(&target.workflow.id)).unwrap();
    let reverted = build_workflow_export(&conn, &target.workflow.id).unwrap();
    assert_eq!(reverted.name, "Old");
    assert!(reverted.containers.iter().any(|c| c.title == "Old step"));
    assert_eq!(count(&conn, "workflows"), 2);
  }

  #[test]
  fn failed_replace_changes_nothing() {
    let mut conn = database();
    let target = import_workflow(&mut conn, "p1", &map("Old", "Old step"), None).unwrap();
    assert!(import_workflow(&mut conn, "p2", &map("New", "New step"), Some(&target.workflow.id)).is_err());
    let mut bad: Value = serde_json::from_str(&map("New", "New step")).unwrap();
    // Passes the first checks but fails half-way through writing: one merge rule per step.
    bad["mergeNodes"] = json!([{ "target": "a", "mergeLogicType": "AND" }, { "target": "a", "mergeLogicType": "OR" }]);
    assert!(import_workflow(&mut conn, "p1", &bad.to_string(), Some(&target.workflow.id)).is_err());
    let kept = build_workflow_export(&conn, &target.workflow.id).unwrap();
    assert_eq!((kept.name.as_str(), kept.containers.len(), kept.connections.len()), ("Old", 2, 2));
  }

  #[test]
  fn replacing_and_undoing_keeps_ids() {
    let mut conn = database();
    let target = import_workflow(&mut conn, "p1", &map("Map", "Save"), None).unwrap().workflow.id;
    let before = build_workflow_export(&conn, &target).unwrap();
    let ids = |export: &WorkflowExport| {
      let mut ids: Vec<String> = export.containers.iter().map(|c| c.id.clone()).collect();
      ids.extend(export.connections.iter().filter_map(|c| c.id.clone()));
      ids.sort();
      ids
    };
    let text = serde_json::to_string(&before).unwrap();

    import_workflow(&mut conn, "p1", &map("Map", "Other"), Some(&target)).unwrap();
    assert_ne!(ids(&build_workflow_export(&conn, &target).unwrap()), ids(&before));
    import_workflow(&mut conn, "p1", &text, Some(&target)).unwrap();
    assert_eq!(ids(&build_workflow_export(&conn, &target).unwrap()), ids(&before));

    // A copy next to the original must not take over its steps.
    let copy = import_workflow(&mut conn, "p1", &text, None).unwrap().workflow.id;
    let copied = ids(&build_workflow_export(&conn, &copy).unwrap());
    assert!(copied.iter().all(|id| !ids(&before).contains(id)));
    assert_eq!(ids(&build_workflow_export(&conn, &target).unwrap()), ids(&before));
  }

  #[test]
  fn renaming_a_map_updates_the_steps_that_open_it() {
    let mut conn = database();
    let mut caller: Value = serde_json::from_str(&map("Save bill", "Save")).unwrap();
    caller["containers"][1]["metadata"]["opensMap"] = json!("store bill");
    caller["containers"][1]["containerType"] = json!("ai");
    let caller = import_workflow(&mut conn, "p1", &caller.to_string(), None).unwrap().workflow.id;
    let opened = import_workflow(&mut conn, "p1", &map("Store bill", "Insert"), None).unwrap().workflow.id;
    let link = |conn: &Connection| {
      let export = build_workflow_export(conn, &caller).unwrap();
      let step = export.containers.into_iter().find(|c| c.title == "Save").unwrap();
      (step.metadata["opensMap"].as_str().unwrap().to_string(), step.metadata["source"].clone())
    };
    import_workflow(&mut conn, "p1", &map("Write bill", "Insert"), Some(&opened)).unwrap();
    assert_eq!(link(&conn), ("Write bill".to_string(), json!("bill.ts")));
    rename_map_links(&conn, "p2", "Write bill", "Wrong project").unwrap();
    rename_map_links(&conn, "p1", "Write bill", "Still in use").unwrap();
    assert_eq!(link(&conn).0, "Write bill");
  }

  #[test]
  fn map_files_are_not_overwritten_when_they_changed() {
    let folder = std::env::temp_dir().join(format!("flowchartmaker-test-{}", Uuid::new_v4()));
    fs::create_dir(&folder).unwrap();
    let path = folder.join("map.flow.json").to_string_lossy().into_owned();
    assert!(read_map_file(path.clone(), None).unwrap_err().contains("not found"));
    assert!(write_map_file(folder.join("map.txt").to_string_lossy().into_owned(), "x".into(), None).is_err());

    let first = write_map_file(path.clone(), "one".into(), None).unwrap().unwrap();
    assert!(read_map_file(path.clone(), Some(first.clone())).unwrap().is_none());
    fs::write(&path, "changed by the AI").unwrap();
    assert!(write_map_file(path.clone(), "two".into(), Some(first.clone())).unwrap().is_none());
    let file = read_map_file(path.clone(), Some(first)).unwrap().unwrap();
    assert_eq!(file.text, "changed by the AI");
    assert!(write_map_file(path.clone(), "two".into(), Some(file.stamp)).unwrap().is_some());
    assert_eq!(fs::read_to_string(&path).unwrap(), "two");
    fs::remove_dir_all(&folder).unwrap();
  }

  #[test]
  fn a_file_link_goes_away_with_its_map() {
    let mut conn = database();
    let id = import_workflow(&mut conn, "p1", &map("Map", "Save"), None).unwrap().workflow.id;
    let path = std::env::temp_dir().join("a.json").to_string_lossy().into_owned();
    save_workflow_file(&conn, &id, Some(&path), "old").unwrap();
    save_workflow_file(&conn, &id, Some(&path), "new").unwrap();
    import_workflow(&mut conn, "p1", &map("Map", "Other"), Some(&id)).unwrap();
    let files = fetch_workflow_files(&conn).unwrap();
    assert_eq!((files.len(), files[0].synced.as_str()), (1, "new"));
    conn.execute("DELETE FROM workflows WHERE id = ?1", [&id]).unwrap();
    assert!(fetch_workflow_files(&conn).unwrap().is_empty());
  }
}
