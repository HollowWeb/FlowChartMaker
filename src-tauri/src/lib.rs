use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{Manager, State};
use uuid::Uuid;

const MAX_NESTING_DEPTH: usize = 3;
const ALLOWED_CONTAINER_TYPES: &[&str] = &[
  "step", "decision", "group", "input", "output", "external",
  "split", "combine", "if_else", "multi_split", "end",
];
const ALLOWED_COLORS: &[&str] = &["blue", "green", "yellow", "purple", "red", "orange", "gray"];
const ALLOWED_CONTROL_FLOW: &[&str] = &["THEN", "AND", "OR", "XOR", "LOOP", "ERROR"];
const ALLOWED_MERGE_LOGIC: &[&str] = &["AND", "OR", "XOR"];
const ALLOWED_COMMENT_TARGETS: &[&str] = &["container", "connection"];
const ALLOWED_COMMENT_STATUSES: &[&str] = &["open", "resolved"];
const ALLOWED_VARIABLE_SCOPES: &[&str] = &["global", "workflow", "step", "subflow-call"];
const ALLOWED_VARIABLE_TYPES: &[&str] = &["string", "number", "boolean"];
const ALLOWED_PARAMETER_TARGET_TYPES: &[&str] = &["container", "subflow_call"];
const ALLOWED_TEST_ASSERTIONS: &[&str] = &[
  "visited_container",
  "visited_connection",
  "terminal_container",
  "context_equals",
  "no_validation_errors",
  "validation_error",
  "validation_warning",
  "validation_finding",
];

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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkflowContract {
  workflow_id: String,
  inputs: Vec<String>,
  outputs: Vec<String>,
  updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SubflowCall {
  id: String,
  workflow_id: String,
  source_container_id: String,
  target_workflow_id: String,
  provided_inputs: Vec<String>,
  expected_outputs: Vec<String>,
  label: Option<String>,
  created_at: String,
  updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkflowVariable {
  id: String,
  project_id: Option<String>,
  workflow_id: Option<String>,
  container_id: Option<String>,
  subflow_call_id: Option<String>,
  scope: String,
  name: String,
  variable_type: String,
  default_value: String,
  created_at: String,
  updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ParameterMapping {
  id: String,
  workflow_id: String,
  target_type: String,
  target_id: String,
  map_key: String,
  map_value: String,
  created_at: String,
  updated_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TestScenarioAssertion {
  id: String,
  assertion_type: String,
  target_id: Option<String>,
  context_key: Option<String>,
  #[serde(skip_serializing_if = "Option::is_none")]
  expected_value: Option<Value>,
  validation_severity: Option<String>,
  validation_code: Option<String>,
  message: Option<String>,
  #[serde(skip_serializing)]
  expected_value_present: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TestScenarioAssertionWire {
  id: String,
  assertion_type: String,
  target_id: Option<String>,
  context_key: Option<String>,
  expected_value: Option<Value>,
  validation_severity: Option<String>,
  validation_code: Option<String>,
  message: Option<String>,
}

impl<'de> Deserialize<'de> for TestScenarioAssertion {
  fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
  where
    D: serde::Deserializer<'de>,
  {
    let raw = Value::deserialize(deserializer)?;
    let expected_value_present = raw.get("expectedValue").is_some();
    let wire: TestScenarioAssertionWire = serde_json::from_value(raw).map_err(serde::de::Error::custom)?;
    Ok(Self {
      id: wire.id,
      assertion_type: wire.assertion_type,
      target_id: wire.target_id,
      context_key: wire.context_key,
      expected_value: wire.expected_value,
      validation_severity: wire.validation_severity,
      validation_code: wire.validation_code,
      message: wire.message,
      expected_value_present,
    })
  }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkflowTestScenario {
  id: String,
  workflow_id: String,
  name: String,
  description: String,
  input_payload: Value,
  decision_policy: String,
  max_steps: i64,
  assertions: Vec<TestScenarioAssertion>,
  created_at: String,
  updated_at: String,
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
  workflow_contracts: Vec<WorkflowContract>,
  subflow_calls: Vec<SubflowCall>,
  workflow_variables: Vec<WorkflowVariable>,
  parameter_mappings: Vec<ParameterMapping>,
  test_scenarios: Vec<WorkflowTestScenario>,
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

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkflowContractInput {
  workflow_id: String,
  inputs: Vec<String>,
  outputs: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SubflowCallInput {
  workflow_id: String,
  source_container_id: String,
  target_workflow_id: String,
  provided_inputs: Vec<String>,
  expected_outputs: Vec<String>,
  label: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SubflowCallUpdateInput {
  id: String,
  source_container_id: String,
  target_workflow_id: String,
  provided_inputs: Vec<String>,
  expected_outputs: Vec<String>,
  label: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkflowVariableInput {
  project_id: Option<String>,
  workflow_id: Option<String>,
  container_id: Option<String>,
  subflow_call_id: Option<String>,
  scope: String,
  name: String,
  variable_type: String,
  default_value: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkflowVariableUpdateInput {
  id: String,
  name: String,
  variable_type: String,
  default_value: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ParameterMappingInput {
  workflow_id: String,
  target_type: String,
  target_id: String,
  map_key: String,
  map_value: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ParameterMappingUpdateInput {
  id: String,
  map_key: String,
  map_value: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkflowTestScenarioInput {
  workflow_id: String,
  name: String,
  description: Option<String>,
  input_payload: Option<Value>,
  decision_policy: Option<String>,
  max_steps: Option<i64>,
  assertions: Option<Vec<TestScenarioAssertion>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkflowTestScenarioUpdateInput {
  id: String,
  name: String,
  description: Option<String>,
  input_payload: Option<Value>,
  decision_policy: Option<String>,
  max_steps: Option<i64>,
  assertions: Option<Vec<TestScenarioAssertion>>,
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
  #[serde(default)]
  contract: Option<ParsedWorkflowContract>,
  #[serde(default)]
  subflow_calls: Vec<ParsedSubflowCall>,
  #[serde(default)]
  variables: Vec<ParsedVariable>,
  #[serde(default)]
  parameter_mappings: Vec<ParsedParameterMapping>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ParsedWorkflowContract {
  #[serde(default)]
  inputs: Vec<String>,
  #[serde(default)]
  outputs: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ParsedSubflowCall {
  #[serde(default)]
  id: Option<String>,
  source: String,
  target_workflow: String,
  #[serde(default)]
  provided_inputs: Vec<String>,
  #[serde(default)]
  expected_outputs: Vec<String>,
  #[serde(default)]
  label: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ParsedVariable {
  scope: String,
  name: String,
  variable_type: String,
  #[serde(default)]
  default_value: String,
  #[serde(default)]
  container: Option<String>,
  #[serde(default)]
  subflow_call: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ParsedParameterMapping {
  target_type: String,
  target_id: String,
  map_key: String,
  map_value: String,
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

fn validate_variable_scope(value: &str) -> Result<String, String> {
  let normalized = value.trim().to_lowercase();
  if ALLOWED_VARIABLE_SCOPES.contains(&normalized.as_str()) {
    Ok(normalized)
  } else {
    Err(format!("Unsupported variable scope: {value}"))
  }
}

fn validate_variable_type(value: &str) -> Result<String, String> {
  let normalized = value.trim().to_lowercase();
  if ALLOWED_VARIABLE_TYPES.contains(&normalized.as_str()) {
    Ok(normalized)
  } else {
    Err(format!("Unsupported variable type: {value}"))
  }
}

fn validate_parameter_target_type(value: &str) -> Result<String, String> {
  let normalized = value.trim().to_lowercase();
  if ALLOWED_PARAMETER_TARGET_TYPES.contains(&normalized.as_str()) {
    Ok(normalized)
  } else {
    Err(format!("Unsupported parameter mapping target type: {value}"))
  }
}

fn validate_decision_policy(value: Option<String>) -> Result<String, String> {
  let normalized = value.unwrap_or_else(|| "first".to_string()).trim().to_lowercase();
  if normalized == "first" || normalized == "last" {
    Ok(normalized)
  } else {
    Err(format!("Unsupported scenario decision policy: {normalized}"))
  }
}

fn validate_test_assertions(assertions: &[TestScenarioAssertion]) -> Result<(), String> {
  for assertion in assertions {
    if assertion.id.trim().is_empty() {
      return Err("Assertion id is required".to_string());
    }
    if !ALLOWED_TEST_ASSERTIONS.contains(&assertion.assertion_type.as_str()) {
      return Err(format!("Unsupported assertion type: {}", assertion.assertion_type));
    }
    match assertion.assertion_type.as_str() {
      "visited_container" | "visited_connection" | "terminal_container" => {
        if assertion.target_id.as_deref().unwrap_or_default().trim().is_empty() {
          return Err(format!("Assertion {} requires targetId", assertion.assertion_type));
        }
      }
      "context_equals" => {
        if assertion.context_key.as_deref().unwrap_or_default().trim().is_empty() {
          return Err("context_equals assertion requires contextKey".to_string());
        }
        if !assertion.expected_value_present {
          return Err("context_equals assertion requires expectedValue (use null explicitly when null is expected)".to_string());
        }
      }
      "validation_error" => {
        if let Some(severity) = assertion.validation_severity.as_deref() {
          if severity != "error" {
            return Err("validation_error assertions cannot specify a non-error validationSeverity".to_string());
          }
        }
      }
      "validation_warning" => {
        if let Some(severity) = assertion.validation_severity.as_deref() {
          if severity != "warning" {
            return Err("validation_warning assertions cannot specify a non-warning validationSeverity".to_string());
          }
        }
      }
      "validation_finding" => {
        if let Some(severity) = assertion.validation_severity.as_deref() {
          if severity != "error" && severity != "warning" && severity != "info" {
            return Err("validation_finding validationSeverity must be error, warning, or info".to_string());
          }
        }
      }
      _ => {}
    }
  }
  Ok(())
}

fn validate_variable_name(value: &str) -> Result<String, String> {
  let trimmed = value.trim().to_lowercase();
  if trimmed.is_empty() {
    return Err("Variable name is required".to_string());
  }
  if !trimmed
    .chars()
    .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
  {
    return Err("Variable name must be alphanumeric (underscore/hyphen allowed)".to_string());
  }
  Ok(trimmed)
}

fn validate_variable_default_value(variable_type: &str, default_value: &str) -> Result<(), String> {
  match variable_type {
    "number" => {
      if !default_value.trim().is_empty() && default_value.trim().parse::<f64>().is_err() {
        return Err("Number variables require a numeric default value".to_string());
      }
    }
    "boolean" => {
      let lowered = default_value.trim().to_lowercase();
      if !default_value.trim().is_empty()
        && lowered != "true"
        && lowered != "false"
        && lowered != "1"
        && lowered != "0"
      {
        return Err("Boolean variables require true/false default value".to_string());
      }
    }
    _ => {}
  }
  Ok(())
}

fn normalize_interface_tokens(values: &[String]) -> Vec<String> {
  let mut seen: HashSet<String> = HashSet::new();
  let mut normalized: Vec<String> = Vec::new();
  for value in values {
    let token = value.trim();
    if token.is_empty() {
      continue;
    }
    let lowered = token.to_lowercase();
    if seen.insert(lowered.clone()) {
      normalized.push(lowered);
    }
  }
  normalized
}

fn open_database(app: &tauri::App) -> Result<Connection, String> {
  let app_data_dir = app
    .path()
    .app_data_dir()
    .map_err(|e| format!("Failed to resolve app data directory: {e}"))?;
  fs::create_dir_all(&app_data_dir).map_err(|e| format!("Failed to create app data directory: {e}"))?;
  let db_path = app_data_dir.join("flowchartmaker.db");
  let conn = Connection::open(db_path).map_err(|e| format!("Failed to open sqlite database: {e}"))?;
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

      CREATE TABLE IF NOT EXISTS workflow_contracts (
        workflow_id TEXT PRIMARY KEY,
        inputs TEXT NOT NULL DEFAULT '[]',
        outputs TEXT NOT NULL DEFAULT '[]',
        updated_at TEXT NOT NULL,
        FOREIGN KEY(workflow_id) REFERENCES workflows(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS subflow_calls (
        id TEXT PRIMARY KEY,
        workflow_id TEXT NOT NULL,
        source_container_id TEXT NOT NULL,
        target_workflow_id TEXT NOT NULL,
        provided_inputs TEXT NOT NULL DEFAULT '[]',
        expected_outputs TEXT NOT NULL DEFAULT '[]',
        label TEXT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(workflow_id) REFERENCES workflows(id) ON DELETE CASCADE,
        FOREIGN KEY(source_container_id) REFERENCES containers(id) ON DELETE CASCADE,
        FOREIGN KEY(target_workflow_id) REFERENCES workflows(id) ON DELETE CASCADE,
        UNIQUE(workflow_id, source_container_id)
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_subflow_calls_workflow_source
        ON subflow_calls(workflow_id, source_container_id);

      CREATE TABLE IF NOT EXISTS workflow_variables (
        id TEXT PRIMARY KEY,
        project_id TEXT NULL,
        workflow_id TEXT NULL,
        container_id TEXT NULL,
        subflow_call_id TEXT NULL,
        scope TEXT NOT NULL,
        name TEXT NOT NULL,
        variable_type TEXT NOT NULL,
        default_value TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE,
        FOREIGN KEY(workflow_id) REFERENCES workflows(id) ON DELETE CASCADE,
        FOREIGN KEY(container_id) REFERENCES containers(id) ON DELETE CASCADE,
        FOREIGN KEY(subflow_call_id) REFERENCES subflow_calls(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS parameter_mappings (
        id TEXT PRIMARY KEY,
        workflow_id TEXT NOT NULL,
        target_type TEXT NOT NULL,
        target_id TEXT NOT NULL,
        map_key TEXT NOT NULL,
        map_value TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(workflow_id, target_type, target_id, map_key),
        FOREIGN KEY(workflow_id) REFERENCES workflows(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS workflow_test_scenarios (
        id TEXT PRIMARY KEY,
        workflow_id TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        input_payload TEXT NOT NULL DEFAULT '{}',
        decision_policy TEXT NOT NULL DEFAULT 'first',
        max_steps INTEGER NOT NULL DEFAULT 200,
        assertions TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY(workflow_id) REFERENCES workflows(id) ON DELETE CASCADE
      );
      "#,
    )
    .map_err(|e| format!("Failed to run schema migrations: {e}"))?;
  ensure_container_position_columns(&conn)?;
  Ok(conn)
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

fn fetch_workflow_contracts(conn: &Connection) -> Result<Vec<WorkflowContract>, String> {
  let mut stmt = conn
    .prepare(
      "SELECT workflow_id, inputs, outputs, updated_at
       FROM workflow_contracts
       ORDER BY workflow_id",
    )
    .map_err(|e| format!("Failed to prepare workflow contracts query: {e}"))?;
  let rows = stmt
    .query_map([], |row| {
      let inputs_str: String = row.get(1)?;
      let outputs_str: String = row.get(2)?;
      let inputs = serde_json::from_str::<Vec<String>>(&inputs_str).unwrap_or_default();
      let outputs = serde_json::from_str::<Vec<String>>(&outputs_str).unwrap_or_default();
      Ok(WorkflowContract {
        workflow_id: row.get(0)?,
        inputs,
        outputs,
        updated_at: row.get(3)?,
      })
    })
    .map_err(|e| format!("Failed to fetch workflow contracts: {e}"))?;
  rows
    .collect::<Result<Vec<_>, _>>()
    .map_err(|e| format!("Failed to decode workflow contracts: {e}"))
}

fn fetch_subflow_calls(conn: &Connection) -> Result<Vec<SubflowCall>, String> {
  let mut stmt = conn
    .prepare(
      "SELECT id, workflow_id, source_container_id, target_workflow_id, provided_inputs, expected_outputs, label, created_at, updated_at
       FROM subflow_calls
       ORDER BY workflow_id, created_at ASC",
    )
    .map_err(|e| format!("Failed to prepare subflow calls query: {e}"))?;
  let rows = stmt
    .query_map([], |row| {
      let provided_inputs_str: String = row.get(4)?;
      let expected_outputs_str: String = row.get(5)?;
      let provided_inputs = serde_json::from_str::<Vec<String>>(&provided_inputs_str).unwrap_or_default();
      let expected_outputs = serde_json::from_str::<Vec<String>>(&expected_outputs_str).unwrap_or_default();
      Ok(SubflowCall {
        id: row.get(0)?,
        workflow_id: row.get(1)?,
        source_container_id: row.get(2)?,
        target_workflow_id: row.get(3)?,
        provided_inputs,
        expected_outputs,
        label: row.get(6)?,
        created_at: row.get(7)?,
        updated_at: row.get(8)?,
      })
    })
    .map_err(|e| format!("Failed to fetch subflow calls: {e}"))?;
  rows
    .collect::<Result<Vec<_>, _>>()
    .map_err(|e| format!("Failed to decode subflow calls: {e}"))
}

fn fetch_workflow_variables(conn: &Connection) -> Result<Vec<WorkflowVariable>, String> {
  let mut stmt = conn
    .prepare(
      "SELECT id, project_id, workflow_id, container_id, subflow_call_id, scope, name, variable_type, default_value, created_at, updated_at
       FROM workflow_variables
       ORDER BY scope, name",
    )
    .map_err(|e| format!("Failed to prepare workflow variables query: {e}"))?;
  let rows = stmt
    .query_map([], |row| {
      Ok(WorkflowVariable {
        id: row.get(0)?,
        project_id: row.get(1)?,
        workflow_id: row.get(2)?,
        container_id: row.get(3)?,
        subflow_call_id: row.get(4)?,
        scope: row.get(5)?,
        name: row.get(6)?,
        variable_type: row.get(7)?,
        default_value: row.get(8)?,
        created_at: row.get(9)?,
        updated_at: row.get(10)?,
      })
    })
    .map_err(|e| format!("Failed to fetch workflow variables: {e}"))?;
  rows
    .collect::<Result<Vec<_>, _>>()
    .map_err(|e| format!("Failed to decode workflow variables: {e}"))
}

fn fetch_parameter_mappings(conn: &Connection) -> Result<Vec<ParameterMapping>, String> {
  let mut stmt = conn
    .prepare(
      "SELECT id, workflow_id, target_type, target_id, map_key, map_value, created_at, updated_at
       FROM parameter_mappings
       ORDER BY workflow_id, target_type, target_id, map_key",
    )
    .map_err(|e| format!("Failed to prepare parameter mappings query: {e}"))?;
  let rows = stmt
    .query_map([], |row| {
      Ok(ParameterMapping {
        id: row.get(0)?,
        workflow_id: row.get(1)?,
        target_type: row.get(2)?,
        target_id: row.get(3)?,
        map_key: row.get(4)?,
        map_value: row.get(5)?,
        created_at: row.get(6)?,
        updated_at: row.get(7)?,
      })
    })
    .map_err(|e| format!("Failed to fetch parameter mappings: {e}"))?;
  rows
    .collect::<Result<Vec<_>, _>>()
    .map_err(|e| format!("Failed to decode parameter mappings: {e}"))
}

fn fetch_test_scenarios(conn: &Connection) -> Result<Vec<WorkflowTestScenario>, String> {
  let mut stmt = conn
    .prepare(
      "SELECT id, workflow_id, name, description, input_payload, decision_policy, max_steps, assertions, created_at, updated_at
       FROM workflow_test_scenarios
       ORDER BY workflow_id, updated_at DESC",
    )
    .map_err(|e| format!("Failed to prepare test scenarios query: {e}"))?;
  let rows = stmt
    .query_map([], |row| {
      let input_payload_str: String = row.get(4)?;
      let assertions_str: String = row.get(7)?;
      let input_payload = serde_json::from_str::<Value>(&input_payload_str).unwrap_or_else(|_| json!({}));
      let assertions = serde_json::from_str::<Vec<TestScenarioAssertion>>(&assertions_str).unwrap_or_default();
      Ok(WorkflowTestScenario {
        id: row.get(0)?,
        workflow_id: row.get(1)?,
        name: row.get(2)?,
        description: row.get(3)?,
        input_payload,
        decision_policy: row.get(5)?,
        max_steps: row.get(6)?,
        assertions,
        created_at: row.get(8)?,
        updated_at: row.get(9)?,
      })
    })
    .map_err(|e| format!("Failed to fetch test scenarios: {e}"))?;
  rows
    .collect::<Result<Vec<_>, _>>()
    .map_err(|e| format!("Failed to decode test scenarios: {e}"))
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
    workflow_contracts: fetch_workflow_contracts(conn)?,
    subflow_calls: fetch_subflow_calls(conn)?,
    workflow_variables: fetch_workflow_variables(conn)?,
    parameter_mappings: fetch_parameter_mappings(conn)?,
    test_scenarios: fetch_test_scenarios(conn)?,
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
  conn
    .execute(
      "UPDATE workflows SET name = ?2, description = ?3, updated_at = ?4 WHERE id = ?1",
      params![&id, name.trim(), description.unwrap_or_default(), now],
    )
    .map_err(|e| format!("Failed to update workflow: {e}"))?;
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
    .execute(
      "DELETE FROM parameter_mappings WHERE target_type = 'container' AND target_id = ?1",
      [&id],
    )
    .map_err(|e| format!("Failed to delete container parameter mappings: {e}"))?;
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

#[tauri::command]
fn upsert_workflow_contract(state: State<AppDb>, input: WorkflowContractInput) -> Result<WorkflowContract, String> {
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  if !workflow_exists(&conn, &input.workflow_id)? {
    return Err("Workflow does not exist".to_string());
  }
  let normalized_inputs = normalize_interface_tokens(&input.inputs);
  let normalized_outputs = normalize_interface_tokens(&input.outputs);
  let now = now_epoch_string();
  conn
    .execute(
      "INSERT INTO workflow_contracts (workflow_id, inputs, outputs, updated_at)
       VALUES (?1, ?2, ?3, ?4)
       ON CONFLICT(workflow_id) DO UPDATE SET
         inputs = excluded.inputs,
         outputs = excluded.outputs,
         updated_at = excluded.updated_at",
      params![
        &input.workflow_id,
        serde_json::to_string(&normalized_inputs).unwrap_or_else(|_| "[]".to_string()),
        serde_json::to_string(&normalized_outputs).unwrap_or_else(|_| "[]".to_string()),
        &now
      ],
    )
    .map_err(|e| format!("Failed to save workflow contract: {e}"))?;
  Ok(WorkflowContract {
    workflow_id: input.workflow_id,
    inputs: normalized_inputs,
    outputs: normalized_outputs,
    updated_at: now,
  })
}

#[tauri::command]
fn delete_workflow_contract(state: State<AppDb>, workflow_id: String) -> Result<(), String> {
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  conn
    .execute("DELETE FROM workflow_contracts WHERE workflow_id = ?1", [&workflow_id])
    .map_err(|e| format!("Failed to delete workflow contract: {e}"))?;
  Ok(())
}

#[tauri::command]
fn create_subflow_call(state: State<AppDb>, input: SubflowCallInput) -> Result<SubflowCall, String> {
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  if !workflow_exists(&conn, &input.workflow_id)? {
    return Err("Workflow does not exist".to_string());
  }
  if input.workflow_id == input.target_workflow_id {
    return Err("Subflow cannot target the same workflow".to_string());
  }
  if !workflow_exists(&conn, &input.target_workflow_id)? {
    return Err("Target workflow does not exist".to_string());
  }
  let duplicate_source: bool = conn
    .query_row(
      "SELECT 1 FROM subflow_calls WHERE workflow_id = ?1 AND source_container_id = ?2 LIMIT 1",
      params![&input.workflow_id, &input.source_container_id],
      |_| Ok(()),
    )
    .optional()
    .map_err(|e| format!("Failed to check existing subflow call: {e}"))?
    .is_some();
  if duplicate_source {
    return Err("This container already has a subflow call".to_string());
  }
  let source_workflow: Option<String> = conn
    .query_row(
      "SELECT workflow_id FROM containers WHERE id = ?1",
      [&input.source_container_id],
      |row| row.get(0),
    )
    .optional()
    .map_err(|e| format!("Failed to resolve subflow source container: {e}"))?;
  if source_workflow.as_deref() != Some(input.workflow_id.as_str()) {
    return Err("Subflow source container must belong to selected workflow".to_string());
  }
  let now = now_epoch_string();
  let created = SubflowCall {
    id: Uuid::new_v4().to_string(),
    workflow_id: input.workflow_id,
    source_container_id: input.source_container_id,
    target_workflow_id: input.target_workflow_id,
    provided_inputs: normalize_interface_tokens(&input.provided_inputs),
    expected_outputs: normalize_interface_tokens(&input.expected_outputs),
    label: input.label.filter(|s| !s.trim().is_empty()),
    created_at: now.clone(),
    updated_at: now,
  };
  conn
    .execute(
      "INSERT INTO subflow_calls (id, workflow_id, source_container_id, target_workflow_id, provided_inputs, expected_outputs, label, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
      params![
        &created.id,
        &created.workflow_id,
        &created.source_container_id,
        &created.target_workflow_id,
        serde_json::to_string(&created.provided_inputs).unwrap_or_else(|_| "[]".to_string()),
        serde_json::to_string(&created.expected_outputs).unwrap_or_else(|_| "[]".to_string()),
        &created.label,
        &created.created_at,
        &created.updated_at
      ],
    )
    .map_err(|e| format!("Failed to create subflow call: {e}"))?;
  Ok(created)
}

#[tauri::command]
fn update_subflow_call(state: State<AppDb>, input: SubflowCallUpdateInput) -> Result<SubflowCall, String> {
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  let (workflow_id, created_at): (String, String) = conn
    .query_row("SELECT workflow_id, created_at FROM subflow_calls WHERE id = ?1", [&input.id], |row| {
      Ok((row.get(0)?, row.get(1)?))
    })
    .map_err(|e| format!("Subflow call does not exist: {e}"))?;
  if workflow_id == input.target_workflow_id {
    return Err("Subflow cannot target the same workflow".to_string());
  }
  if !workflow_exists(&conn, &input.target_workflow_id)? {
    return Err("Target workflow does not exist".to_string());
  }
  let source_workflow: Option<String> = conn
    .query_row(
      "SELECT workflow_id FROM containers WHERE id = ?1",
      [&input.source_container_id],
      |row| row.get(0),
    )
    .optional()
    .map_err(|e| format!("Failed to resolve subflow source container: {e}"))?;
  if source_workflow.as_deref() != Some(workflow_id.as_str()) {
    return Err("Subflow source container must belong to subflow workflow".to_string());
  }
  let duplicate_source: bool = conn
    .query_row(
      "SELECT 1 FROM subflow_calls WHERE workflow_id = ?1 AND source_container_id = ?2 AND id != ?3 LIMIT 1",
      params![&workflow_id, &input.source_container_id, &input.id],
      |_| Ok(()),
    )
    .optional()
    .map_err(|e| format!("Failed to check existing subflow call: {e}"))?
    .is_some();
  if duplicate_source {
    return Err("This container already has a subflow call".to_string());
  }
  let now = now_epoch_string();
  let provided_inputs = normalize_interface_tokens(&input.provided_inputs);
  let expected_outputs = normalize_interface_tokens(&input.expected_outputs);
  let label = input.label.filter(|s| !s.trim().is_empty());
  conn
    .execute(
      "UPDATE subflow_calls
       SET source_container_id = ?2, target_workflow_id = ?3, provided_inputs = ?4, expected_outputs = ?5, label = ?6, updated_at = ?7
       WHERE id = ?1",
      params![
        &input.id,
        &input.source_container_id,
        &input.target_workflow_id,
        serde_json::to_string(&provided_inputs).unwrap_or_else(|_| "[]".to_string()),
        serde_json::to_string(&expected_outputs).unwrap_or_else(|_| "[]".to_string()),
        &label,
        &now
      ],
    )
    .map_err(|e| format!("Failed to update subflow call: {e}"))?;
  Ok(SubflowCall {
    id: input.id,
    workflow_id,
    source_container_id: input.source_container_id,
    target_workflow_id: input.target_workflow_id,
    provided_inputs,
    expected_outputs,
    label,
    created_at,
    updated_at: now,
  })
}

#[tauri::command]
fn delete_subflow_call(state: State<AppDb>, id: String) -> Result<(), String> {
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  conn
    .execute(
      "DELETE FROM parameter_mappings WHERE target_type = 'subflow_call' AND target_id = ?1",
      [&id],
    )
    .map_err(|e| format!("Failed to delete subflow parameter mappings: {e}"))?;
  conn
    .execute("DELETE FROM subflow_calls WHERE id = ?1", [&id])
    .map_err(|e| format!("Failed to delete subflow call: {e}"))?;
  Ok(())
}

#[tauri::command]
fn create_workflow_variable(state: State<AppDb>, input: WorkflowVariableInput) -> Result<WorkflowVariable, String> {
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  let scope = validate_variable_scope(&input.scope)?;
  let variable_type = validate_variable_type(&input.variable_type)?;
  let name = validate_variable_name(&input.name)?;
  let default_value = input.default_value.unwrap_or_default();
  validate_variable_default_value(&variable_type, &default_value)?;

  let (project_id, workflow_id, container_id, subflow_call_id) = match scope.as_str() {
    "global" => {
      let pid = input
        .project_id
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| "Global variables require projectId".to_string())?;
      if !project_exists(&conn, &pid)? {
        return Err("Project does not exist".to_string());
      }
      (Some(pid), None, None, None)
    }
    "workflow" => {
      let wid = input
        .workflow_id
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| "Workflow variables require workflowId".to_string())?;
      if !workflow_exists(&conn, &wid)? {
        return Err("Workflow does not exist".to_string());
      }
      (None, Some(wid), None, None)
    }
    "step" => {
      let cid = input
        .container_id
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| "Step variables require containerId".to_string())?;
      let container_workflow: String = conn
        .query_row("SELECT workflow_id FROM containers WHERE id = ?1", [&cid], |row| row.get(0))
        .map_err(|e| format!("Step container does not exist: {e}"))?;
      (None, Some(container_workflow), Some(cid), None)
    }
    "subflow-call" => {
      let sfid = input
        .subflow_call_id
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| "Subflow-call variables require subflowCallId".to_string())?;
      let subflow_workflow: String = conn
        .query_row("SELECT workflow_id FROM subflow_calls WHERE id = ?1", [&sfid], |row| row.get(0))
        .map_err(|e| format!("Subflow call does not exist: {e}"))?;
      (None, Some(subflow_workflow), None, Some(sfid))
    }
    _ => return Err("Invalid variable scope".to_string()),
  };

  let duplicate = match scope.as_str() {
    "global" => conn
      .query_row(
        "SELECT 1 FROM workflow_variables WHERE scope = 'global' AND project_id = ?1 AND name = ?2 LIMIT 1",
        params![project_id.as_ref(), &name],
        |_| Ok(()),
      )
      .optional()
      .map_err(|e| format!("Failed to check variable duplicate: {e}"))?
      .is_some(),
    "workflow" => conn
      .query_row(
        "SELECT 1 FROM workflow_variables WHERE scope = 'workflow' AND workflow_id = ?1 AND name = ?2 LIMIT 1",
        params![workflow_id.as_ref(), &name],
        |_| Ok(()),
      )
      .optional()
      .map_err(|e| format!("Failed to check variable duplicate: {e}"))?
      .is_some(),
    "step" => conn
      .query_row(
        "SELECT 1 FROM workflow_variables WHERE scope = 'step' AND container_id = ?1 AND name = ?2 LIMIT 1",
        params![container_id.as_ref(), &name],
        |_| Ok(()),
      )
      .optional()
      .map_err(|e| format!("Failed to check variable duplicate: {e}"))?
      .is_some(),
    "subflow-call" => conn
      .query_row(
        "SELECT 1 FROM workflow_variables WHERE scope = 'subflow-call' AND subflow_call_id = ?1 AND name = ?2 LIMIT 1",
        params![subflow_call_id.as_ref(), &name],
        |_| Ok(()),
      )
      .optional()
      .map_err(|e| format!("Failed to check variable duplicate: {e}"))?
      .is_some(),
    _ => false,
  };
  if duplicate {
    return Err(format!("Variable '{name}' already exists in this scope"));
  }

  let now = now_epoch_string();
  let created = WorkflowVariable {
    id: Uuid::new_v4().to_string(),
    project_id,
    workflow_id,
    container_id,
    subflow_call_id,
    scope,
    name,
    variable_type,
    default_value,
    created_at: now.clone(),
    updated_at: now,
  };
  conn
    .execute(
      "INSERT INTO workflow_variables (id, project_id, workflow_id, container_id, subflow_call_id, scope, name, variable_type, default_value, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
      params![
        &created.id,
        &created.project_id,
        &created.workflow_id,
        &created.container_id,
        &created.subflow_call_id,
        &created.scope,
        &created.name,
        &created.variable_type,
        &created.default_value,
        &created.created_at,
        &created.updated_at
      ],
    )
    .map_err(|e| format!("Failed to create workflow variable: {e}"))?;
  Ok(created)
}

#[tauri::command]
fn update_workflow_variable(state: State<AppDb>, input: WorkflowVariableUpdateInput) -> Result<WorkflowVariable, String> {
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  let existing: WorkflowVariable = conn
    .query_row(
      "SELECT id, project_id, workflow_id, container_id, subflow_call_id, scope, name, variable_type, default_value, created_at, updated_at
       FROM workflow_variables WHERE id = ?1",
      [&input.id],
      |row| {
        Ok(WorkflowVariable {
          id: row.get(0)?,
          project_id: row.get(1)?,
          workflow_id: row.get(2)?,
          container_id: row.get(3)?,
          subflow_call_id: row.get(4)?,
          scope: row.get(5)?,
          name: row.get(6)?,
          variable_type: row.get(7)?,
          default_value: row.get(8)?,
          created_at: row.get(9)?,
          updated_at: row.get(10)?,
        })
      },
    )
    .map_err(|e| format!("Variable does not exist: {e}"))?;
  let variable_type = validate_variable_type(&input.variable_type)?;
  let name = validate_variable_name(&input.name)?;
  let default_value = input.default_value.unwrap_or_default();
  validate_variable_default_value(&variable_type, &default_value)?;

  let duplicate = match existing.scope.as_str() {
    "global" => conn
      .query_row(
        "SELECT 1 FROM workflow_variables WHERE scope = 'global' AND project_id = ?1 AND name = ?2 AND id != ?3 LIMIT 1",
        params![&existing.project_id, &name, &input.id],
        |_| Ok(()),
      )
      .optional()
      .map_err(|e| format!("Failed to check variable duplicate: {e}"))?
      .is_some(),
    "workflow" => conn
      .query_row(
        "SELECT 1 FROM workflow_variables WHERE scope = 'workflow' AND workflow_id = ?1 AND name = ?2 AND id != ?3 LIMIT 1",
        params![&existing.workflow_id, &name, &input.id],
        |_| Ok(()),
      )
      .optional()
      .map_err(|e| format!("Failed to check variable duplicate: {e}"))?
      .is_some(),
    "step" => conn
      .query_row(
        "SELECT 1 FROM workflow_variables WHERE scope = 'step' AND container_id = ?1 AND name = ?2 AND id != ?3 LIMIT 1",
        params![&existing.container_id, &name, &input.id],
        |_| Ok(()),
      )
      .optional()
      .map_err(|e| format!("Failed to check variable duplicate: {e}"))?
      .is_some(),
    "subflow-call" => conn
      .query_row(
        "SELECT 1 FROM workflow_variables WHERE scope = 'subflow-call' AND subflow_call_id = ?1 AND name = ?2 AND id != ?3 LIMIT 1",
        params![&existing.subflow_call_id, &name, &input.id],
        |_| Ok(()),
      )
      .optional()
      .map_err(|e| format!("Failed to check variable duplicate: {e}"))?
      .is_some(),
    _ => false,
  };
  if duplicate {
    return Err(format!("Variable '{name}' already exists in this scope"));
  }

  let now = now_epoch_string();
  conn
    .execute(
      "UPDATE workflow_variables SET name = ?2, variable_type = ?3, default_value = ?4, updated_at = ?5 WHERE id = ?1",
      params![&input.id, &name, &variable_type, &default_value, &now],
    )
    .map_err(|e| format!("Failed to update workflow variable: {e}"))?;
  Ok(WorkflowVariable {
    id: input.id,
    project_id: existing.project_id,
    workflow_id: existing.workflow_id,
    container_id: existing.container_id,
    subflow_call_id: existing.subflow_call_id,
    scope: existing.scope,
    name,
    variable_type,
    default_value,
    created_at: existing.created_at,
    updated_at: now,
  })
}

#[tauri::command]
fn delete_workflow_variable(state: State<AppDb>, id: String) -> Result<(), String> {
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  conn
    .execute("DELETE FROM workflow_variables WHERE id = ?1", [&id])
    .map_err(|e| format!("Failed to delete workflow variable: {e}"))?;
  Ok(())
}

#[tauri::command]
fn create_parameter_mapping(state: State<AppDb>, input: ParameterMappingInput) -> Result<ParameterMapping, String> {
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  if !workflow_exists(&conn, &input.workflow_id)? {
    return Err("Workflow does not exist".to_string());
  }
  let target_type = validate_parameter_target_type(&input.target_type)?;
  if input.map_key.trim().is_empty() || input.map_value.trim().is_empty() {
    return Err("Parameter mapping key and value are required".to_string());
  }
  let now = now_epoch_string();
  let created = ParameterMapping {
    id: Uuid::new_v4().to_string(),
    workflow_id: input.workflow_id,
    target_type,
    target_id: input.target_id,
    map_key: input.map_key.trim().to_string(),
    map_value: input.map_value.trim().to_string(),
    created_at: now.clone(),
    updated_at: now,
  };
  conn
    .execute(
      "INSERT INTO parameter_mappings (id, workflow_id, target_type, target_id, map_key, map_value, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
      params![
        &created.id,
        &created.workflow_id,
        &created.target_type,
        &created.target_id,
        &created.map_key,
        &created.map_value,
        &created.created_at,
        &created.updated_at
      ],
    )
    .map_err(|e| format!("Failed to create parameter mapping: {e}"))?;
  Ok(created)
}

#[tauri::command]
fn update_parameter_mapping(state: State<AppDb>, input: ParameterMappingUpdateInput) -> Result<ParameterMapping, String> {
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  let (workflow_id, target_type, target_id, created_at): (String, String, String, String) = conn
    .query_row(
      "SELECT workflow_id, target_type, target_id, created_at FROM parameter_mappings WHERE id = ?1",
      [&input.id],
      |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
    )
    .map_err(|e| format!("Parameter mapping does not exist: {e}"))?;
  if input.map_key.trim().is_empty() || input.map_value.trim().is_empty() {
    return Err("Parameter mapping key and value are required".to_string());
  }
  let now = now_epoch_string();
  let map_key = input.map_key.trim().to_string();
  let map_value = input.map_value.trim().to_string();
  conn
    .execute(
      "UPDATE parameter_mappings SET map_key = ?2, map_value = ?3, updated_at = ?4 WHERE id = ?1",
      params![&input.id, &map_key, &map_value, &now],
    )
    .map_err(|e| format!("Failed to update parameter mapping: {e}"))?;
  Ok(ParameterMapping {
    id: input.id,
    workflow_id,
    target_type,
    target_id,
    map_key,
    map_value,
    created_at,
    updated_at: now,
  })
}

#[tauri::command]
fn delete_parameter_mapping(state: State<AppDb>, id: String) -> Result<(), String> {
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  conn
    .execute("DELETE FROM parameter_mappings WHERE id = ?1", [&id])
    .map_err(|e| format!("Failed to delete parameter mapping: {e}"))?;
  Ok(())
}

#[tauri::command]
fn create_test_scenario(state: State<AppDb>, input: WorkflowTestScenarioInput) -> Result<WorkflowTestScenario, String> {
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  if !workflow_exists(&conn, &input.workflow_id)? {
    return Err("Workflow does not exist".to_string());
  }
  let name = input.name.trim().to_string();
  if name.is_empty() {
    return Err("Scenario name is required".to_string());
  }
  let decision_policy = validate_decision_policy(input.decision_policy)?;
  let max_steps = input.max_steps.unwrap_or(200).clamp(1, 5000);
  let input_payload = input.input_payload.unwrap_or_else(|| json!({}));
  if !input_payload.is_object() {
    return Err("Scenario input payload must be a JSON object".to_string());
  }
  let assertions = input.assertions.unwrap_or_default();
  validate_test_assertions(&assertions)?;
  let now = now_epoch_string();
  let created = WorkflowTestScenario {
    id: Uuid::new_v4().to_string(),
    workflow_id: input.workflow_id,
    name,
    description: input.description.unwrap_or_default(),
    input_payload,
    decision_policy,
    max_steps,
    assertions,
    created_at: now.clone(),
    updated_at: now,
  };
  conn
    .execute(
      "INSERT INTO workflow_test_scenarios (id, workflow_id, name, description, input_payload, decision_policy, max_steps, assertions, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
      params![
        &created.id,
        &created.workflow_id,
        &created.name,
        &created.description,
        serde_json::to_string(&created.input_payload).unwrap_or_else(|_| "{}".to_string()),
        &created.decision_policy,
        created.max_steps,
        serde_json::to_string(&created.assertions).unwrap_or_else(|_| "[]".to_string()),
        &created.created_at,
        &created.updated_at
      ],
    )
    .map_err(|e| format!("Failed to create test scenario: {e}"))?;
  Ok(created)
}

#[tauri::command]
fn update_test_scenario(state: State<AppDb>, input: WorkflowTestScenarioUpdateInput) -> Result<WorkflowTestScenario, String> {
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  let (workflow_id, created_at): (String, String) = conn
    .query_row(
      "SELECT workflow_id, created_at FROM workflow_test_scenarios WHERE id = ?1",
      [&input.id],
      |row| Ok((row.get(0)?, row.get(1)?)),
    )
    .map_err(|e| format!("Test scenario does not exist: {e}"))?;
  let name = input.name.trim().to_string();
  if name.is_empty() {
    return Err("Scenario name is required".to_string());
  }
  let decision_policy = validate_decision_policy(input.decision_policy)?;
  let max_steps = input.max_steps.unwrap_or(200).clamp(1, 5000);
  let input_payload = input.input_payload.unwrap_or_else(|| json!({}));
  if !input_payload.is_object() {
    return Err("Scenario input payload must be a JSON object".to_string());
  }
  let assertions = input.assertions.unwrap_or_default();
  validate_test_assertions(&assertions)?;
  let now = now_epoch_string();
  let description = input.description.unwrap_or_default();
  conn
    .execute(
      "UPDATE workflow_test_scenarios
       SET name = ?2, description = ?3, input_payload = ?4, decision_policy = ?5, max_steps = ?6, assertions = ?7, updated_at = ?8
       WHERE id = ?1",
      params![
        &input.id,
        &name,
        &description,
        serde_json::to_string(&input_payload).unwrap_or_else(|_| "{}".to_string()),
        &decision_policy,
        max_steps,
        serde_json::to_string(&assertions).unwrap_or_else(|_| "[]".to_string()),
        &now
      ],
    )
    .map_err(|e| format!("Failed to update test scenario: {e}"))?;
  Ok(WorkflowTestScenario {
    id: input.id,
    workflow_id,
    name,
    description,
    input_payload,
    decision_policy,
    max_steps,
    assertions,
    created_at,
    updated_at: now,
  })
}

#[tauri::command]
fn delete_test_scenario(state: State<AppDb>, id: String) -> Result<(), String> {
  let conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  conn
    .execute("DELETE FROM workflow_test_scenarios WHERE id = ?1", [&id])
    .map_err(|e| format!("Failed to delete test scenario: {e}"))?;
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

  let contract = fetch_workflow_contracts(conn)?
    .into_iter()
    .find(|contract| contract.workflow_id == workflow.id)
    .map(|contract| ParsedWorkflowContract {
      inputs: contract.inputs,
      outputs: contract.outputs,
    });

  let exported_subflow_calls = fetch_subflow_calls(conn)?
    .into_iter()
    .filter(|call| call.workflow_id == workflow.id)
    .map(|call| ParsedSubflowCall {
      id: if call.id.is_empty() { None } else { Some(call.id) },
      source: call.source_container_id,
      target_workflow: call.target_workflow_id,
      provided_inputs: call.provided_inputs,
      expected_outputs: call.expected_outputs,
      label: call.label,
    })
    .collect::<Vec<_>>();

  let container_ids: HashSet<String> = containers.iter().map(|c| c.id.clone()).collect();
  let exported_variables = fetch_workflow_variables(conn)?
    .into_iter()
    .filter(|variable| {
      variable.scope == "workflow" && variable.workflow_id.as_deref() == Some(workflow.id.as_str())
        || variable.scope == "step"
          && variable
            .container_id
            .as_ref()
            .map(|id| container_ids.contains(id))
            .unwrap_or(false)
    })
    .map(|variable| ParsedVariable {
      scope: variable.scope,
      name: variable.name,
      variable_type: variable.variable_type,
      default_value: variable.default_value,
      container: variable.container_id,
      subflow_call: variable.subflow_call_id,
    })
    .collect::<Vec<_>>();

  let exported_parameter_mappings = fetch_parameter_mappings(conn)?
    .into_iter()
    .filter(|mapping| mapping.workflow_id == workflow.id)
    .map(|mapping| ParsedParameterMapping {
      target_type: mapping.target_type,
      target_id: mapping.target_id,
      map_key: mapping.map_key,
      map_value: mapping.map_value,
    })
    .collect::<Vec<_>>();

  Ok(WorkflowExport {
    name: workflow.name,
    description: workflow.description,
    containers: exported_containers,
    connections: exported_connections,
    merge_nodes: exported_merge_nodes,
    contract,
    subflow_calls: exported_subflow_calls,
    variables: exported_variables,
    parameter_mappings: exported_parameter_mappings,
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
  for subflow_call in &export.subflow_calls {
    if !seen_ids.contains(&subflow_call.source) {
      return Err(format!("SubflowCall source references unknown container: {}", subflow_call.source));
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
) -> Result<ImportWorkflowResult, String> {
  let parsed: WorkflowExport =
    serde_json::from_str(&text).map_err(|e| format!("Invalid workflow JSON: {e}"))?;
  validate_workflow_export(&parsed)?;
  let mut conn = state.conn.lock().map_err(|_| "Database lock poisoned".to_string())?;
  if !project_exists(&conn, &project_id)? {
    return Err("Target project does not exist".to_string());
  }

  let tx = conn
    .transaction()
    .map_err(|e| format!("Failed to start import transaction: {e}"))?;
  let now = now_epoch_string();
  let workflow = Workflow {
    id: Uuid::new_v4().to_string(),
    project_id: project_id.clone(),
    name: parsed.name,
    description: parsed.description,
    created_at: now.clone(),
    updated_at: now,
  };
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

  let mut imported_id_map: HashMap<String, String> = HashMap::new();
  let mut imported_subflow_id_map: HashMap<String, String> = HashMap::new();
  for (index, container) in parsed.containers.iter().enumerate() {
    imported_id_map.insert(container.id.clone(), Uuid::new_v4().to_string());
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
        Uuid::new_v4().to_string(),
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

  if let Some(contract) = &parsed.contract {
    if !contract.inputs.is_empty() || !contract.outputs.is_empty() {
      tx.execute(
        "INSERT INTO workflow_contracts (workflow_id, inputs, outputs, updated_at)
         VALUES (?1, ?2, ?3, ?4)",
        params![
          &workflow.id,
          serde_json::to_string(&contract.inputs).unwrap_or_else(|_| "[]".to_string()),
          serde_json::to_string(&contract.outputs).unwrap_or_else(|_| "[]".to_string()),
          &workflow.updated_at
        ],
      )
      .map_err(|e| format!("Failed to insert imported workflow contract: {e}"))?;
    }
  }

  for subflow_call in &parsed.subflow_calls {
    if subflow_call.target_workflow == workflow.id {
      return Err("Subflow cannot target the same workflow being imported".to_string());
    }
    if !workflow_exists(&tx, &subflow_call.target_workflow)? {
      return Err(format!(
        "Subflow target workflow does not exist: {}",
        subflow_call.target_workflow
      ));
    }
    let mapped_source = imported_id_map
      .get(&subflow_call.source)
      .ok_or_else(|| format!("Subflow source container was not imported: {}", subflow_call.source))?;
    let new_subflow_id = Uuid::new_v4().to_string();
    if let Some(export_id) = &subflow_call.id {
      imported_subflow_id_map.insert(export_id.clone(), new_subflow_id.clone());
    }
    tx.execute(
      "INSERT INTO subflow_calls (id, workflow_id, source_container_id, target_workflow_id, provided_inputs, expected_outputs, label, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
      params![
        &new_subflow_id,
        &workflow.id,
        mapped_source,
        &subflow_call.target_workflow,
        serde_json::to_string(&subflow_call.provided_inputs).unwrap_or_else(|_| "[]".to_string()),
        serde_json::to_string(&subflow_call.expected_outputs).unwrap_or_else(|_| "[]".to_string()),
        &subflow_call.label,
        &workflow.created_at,
        &workflow.updated_at
      ],
    )
    .map_err(|e| format!("Failed to insert imported subflow call: {e}"))?;
  }

  for variable in &parsed.variables {
    let scope = validate_variable_scope(&variable.scope)?;
    let variable_type = validate_variable_type(&variable.variable_type)?;
    let name = validate_variable_name(&variable.name)?;
    validate_variable_default_value(&variable_type, &variable.default_value)?;
    let variable_scope_fields: Option<(Option<String>, Option<String>, Option<String>, Option<String>)> = match scope.as_str() {
      "workflow" => Some((None, Some(workflow.id.clone()), None, None)),
      "step" => {
        let mapped_container = variable
          .container
          .as_ref()
          .and_then(|id| imported_id_map.get(id))
          .ok_or_else(|| format!("Variable container was not imported: {}", variable.container.as_deref().unwrap_or_default()))?;
        Some((None, Some(workflow.id.clone()), Some(mapped_container.clone()), None))
      }
      "subflow-call" => {
        let mapped_subflow = variable
          .subflow_call
          .as_ref()
          .and_then(|id| imported_subflow_id_map.get(id))
          .ok_or_else(|| format!("Variable subflow call was not imported: {}", variable.subflow_call.as_deref().unwrap_or_default()))?;
        Some((None, Some(workflow.id.clone()), None, Some(mapped_subflow.clone())))
      }
      _ => None,
    };
    if let Some((project_id, workflow_id_var, container_id, subflow_call_id)) = variable_scope_fields {
      tx.execute(
        "INSERT INTO workflow_variables (id, project_id, workflow_id, container_id, subflow_call_id, scope, name, variable_type, default_value, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
          Uuid::new_v4().to_string(),
          &project_id,
          &workflow_id_var,
          &container_id,
          &subflow_call_id,
          &scope,
          &name,
          &variable_type,
          &variable.default_value,
          &workflow.created_at,
          &workflow.updated_at
        ],
      )
      .map_err(|e| format!("Failed to insert imported variable: {e}"))?;
    }
  }

  for mapping in &parsed.parameter_mappings {
    let target_type = validate_parameter_target_type(&mapping.target_type)?;
    let mapped_target = if target_type == "container" {
      imported_id_map
        .get(&mapping.target_id)
        .cloned()
        .ok_or_else(|| format!("Parameter mapping target container was not imported: {}", mapping.target_id))?
    } else if target_type == "subflow_call" {
      imported_subflow_id_map
        .get(&mapping.target_id)
        .cloned()
        .ok_or_else(|| format!("Parameter mapping target subflow was not imported: {}", mapping.target_id))?
    } else {
      mapping.target_id.clone()
    };
    tx.execute(
      "INSERT INTO parameter_mappings (id, workflow_id, target_type, target_id, map_key, map_value, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
      params![
        Uuid::new_v4().to_string(),
        &workflow.id,
        &target_type,
        &mapped_target,
        &mapping.map_key,
        &mapping.map_value,
        &workflow.created_at,
        &workflow.updated_at
      ],
    )
    .map_err(|e| format!("Failed to insert imported parameter mapping: {e}"))?;
  }

  tx.commit()
    .map_err(|e| format!("Failed to commit import: {e}"))?;

  Ok(ImportWorkflowResult {
    workflow,
    imported_container_count: parsed.containers.len(),
    imported_connection_count: parsed.connections.len(),
  })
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

  let mut connection_id_map: HashMap<String, String> = HashMap::new();
  for (source_connection_id, from_id, to_id, control_flow_type, label) in &source_connections {
    let new_connection_id = Uuid::new_v4().to_string();
    connection_id_map.insert(source_connection_id.clone(), new_connection_id.clone());
    tx.execute(
      "INSERT INTO connections (id, workflow_id, from_container_id, to_container_id, control_flow_type, label)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
      params![
        &new_connection_id,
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

  let source_contract: Option<(String, String)> = tx
    .query_row(
      "SELECT inputs, outputs FROM workflow_contracts WHERE workflow_id = ?1",
      [&source_workflow.id],
      |row| Ok((row.get(0)?, row.get(1)?)),
    )
    .optional()
    .map_err(|e| format!("Failed to read source workflow contract: {e}"))?;
  if let Some((inputs, outputs)) = source_contract {
    tx.execute(
      "INSERT INTO workflow_contracts (workflow_id, inputs, outputs, updated_at)
       VALUES (?1, ?2, ?3, ?4)",
      params![&target_workflow.id, inputs, outputs, now],
    )
    .map_err(|e| format!("Failed to copy workflow contract: {e}"))?;
  }

  let mut source_subflow_stmt = tx
    .prepare(
      "SELECT id, source_container_id, target_workflow_id, provided_inputs, expected_outputs, label
       FROM subflow_calls WHERE workflow_id = ?1",
    )
    .map_err(|e| format!("Failed to prepare source subflow calls query: {e}"))?;
  let source_subflow_calls = source_subflow_stmt
    .query_map([&source_workflow.id], |row| {
      Ok((
        row.get::<_, String>(0)?,
        row.get::<_, String>(1)?,
        row.get::<_, String>(2)?,
        row.get::<_, String>(3)?,
        row.get::<_, String>(4)?,
        row.get::<_, Option<String>>(5)?,
      ))
    })
    .map_err(|e| format!("Failed to fetch source subflow calls: {e}"))?
    .collect::<Result<Vec<_>, _>>()
    .map_err(|e| format!("Failed to decode source subflow calls: {e}"))?;
  drop(source_subflow_stmt);

  let mut subflow_id_map: HashMap<String, String> = HashMap::new();
  for (source_subflow_id, source_container_id, target_workflow_id, provided_inputs, expected_outputs, label) in
    &source_subflow_calls
  {
    let mapped_source = id_map
      .get(source_container_id)
      .ok_or_else(|| format!("Missing mapped container for subflow source: {source_container_id}"))?;
    if target_workflow_id == &target_workflow.id {
      return Err("Reused workflow cannot include a self-targeting subflow call".to_string());
    }
    let new_subflow_id = Uuid::new_v4().to_string();
    subflow_id_map.insert(source_subflow_id.clone(), new_subflow_id.clone());
    tx.execute(
      "INSERT INTO subflow_calls (id, workflow_id, source_container_id, target_workflow_id, provided_inputs, expected_outputs, label, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
      params![
        &new_subflow_id,
        &target_workflow.id,
        mapped_source,
        target_workflow_id,
        provided_inputs,
        expected_outputs,
        label,
        now,
        now
      ],
    )
    .map_err(|e| format!("Failed to copy subflow call: {e}"))?;
  }

  let mut source_variables_stmt = tx
    .prepare(
      "SELECT scope, name, variable_type, default_value, container_id, subflow_call_id
       FROM workflow_variables WHERE workflow_id = ?1 OR container_id IN (SELECT id FROM containers WHERE workflow_id = ?1)",
    )
    .map_err(|e| format!("Failed to prepare source variables query: {e}"))?;
  let source_variables = source_variables_stmt
    .query_map(params![&source_workflow.id, &source_workflow.id], |row| {
      Ok((
        row.get::<_, String>(0)?,
        row.get::<_, String>(1)?,
        row.get::<_, String>(2)?,
        row.get::<_, String>(3)?,
        row.get::<_, Option<String>>(4)?,
        row.get::<_, Option<String>>(5)?,
      ))
    })
    .map_err(|e| format!("Failed to fetch source variables: {e}"))?
    .collect::<Result<Vec<_>, _>>()
    .map_err(|e| format!("Failed to decode source variables: {e}"))?;
  drop(source_variables_stmt);

  for (scope, name, variable_type, default_value, container_id, subflow_call_id) in &source_variables {
    let mapped_container = container_id.as_ref().and_then(|id| id_map.get(id)).cloned();
    let mapped_subflow = subflow_call_id.as_ref().and_then(|id| subflow_id_map.get(id)).cloned();
    tx.execute(
      "INSERT INTO workflow_variables (id, project_id, workflow_id, container_id, subflow_call_id, scope, name, variable_type, default_value, created_at, updated_at)
       VALUES (?1, NULL, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
      params![
        Uuid::new_v4().to_string(),
        &target_workflow.id,
        &mapped_container,
        &mapped_subflow,
        scope,
        name,
        variable_type,
        default_value,
        now,
        now
      ],
    )
    .map_err(|e| format!("Failed to copy workflow variable: {e}"))?;
  }

  let mut source_mappings_stmt = tx
    .prepare(
      "SELECT target_type, target_id, map_key, map_value
       FROM parameter_mappings WHERE workflow_id = ?1",
    )
    .map_err(|e| format!("Failed to prepare source parameter mappings query: {e}"))?;
  let source_mappings = source_mappings_stmt
    .query_map([&source_workflow.id], |row| {
      Ok((
        row.get::<_, String>(0)?,
        row.get::<_, String>(1)?,
        row.get::<_, String>(2)?,
        row.get::<_, String>(3)?,
      ))
    })
    .map_err(|e| format!("Failed to fetch source parameter mappings: {e}"))?
    .collect::<Result<Vec<_>, _>>()
    .map_err(|e| format!("Failed to decode source parameter mappings: {e}"))?;
  drop(source_mappings_stmt);

  for (target_type, target_id, map_key, map_value) in &source_mappings {
    let mapped_target = if target_type == "container" {
      id_map.get(target_id).cloned()
    } else if target_type == "subflow_call" {
      subflow_id_map.get(target_id).cloned()
    } else {
      None
    };
    if mapped_target.is_none() {
      continue;
    }
    tx.execute(
      "INSERT INTO parameter_mappings (id, workflow_id, target_type, target_id, map_key, map_value, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
      params![
        Uuid::new_v4().to_string(),
        &target_workflow.id,
        target_type,
        mapped_target,
        map_key,
        map_value,
        now,
        now
      ],
    )
    .map_err(|e| format!("Failed to copy parameter mapping: {e}"))?;
  }

  let mut source_scenarios_stmt = tx
    .prepare(
      "SELECT name, description, input_payload, decision_policy, max_steps, assertions
       FROM workflow_test_scenarios WHERE workflow_id = ?1",
    )
    .map_err(|e| format!("Failed to prepare source test scenarios query: {e}"))?;
  let source_scenarios = source_scenarios_stmt
    .query_map([&source_workflow.id], |row| {
      Ok((
        row.get::<_, String>(0)?,
        row.get::<_, String>(1)?,
        row.get::<_, String>(2)?,
        row.get::<_, String>(3)?,
        row.get::<_, i64>(4)?,
        row.get::<_, String>(5)?,
      ))
    })
    .map_err(|e| format!("Failed to fetch source test scenarios: {e}"))?
    .collect::<Result<Vec<_>, _>>()
    .map_err(|e| format!("Failed to decode source test scenarios: {e}"))?;
  drop(source_scenarios_stmt);

  for (name, description, input_payload, decision_policy, max_steps, assertions_json) in &source_scenarios {
    let mut assertions = serde_json::from_str::<Vec<TestScenarioAssertion>>(assertions_json).unwrap_or_default();
    for assertion in &mut assertions {
      if assertion.assertion_type == "visited_container" || assertion.assertion_type == "terminal_container" {
        assertion.target_id = assertion
          .target_id
          .as_ref()
          .and_then(|target_id| id_map.get(target_id))
          .cloned();
      } else if assertion.assertion_type == "visited_connection" {
        assertion.target_id = assertion
          .target_id
          .as_ref()
          .and_then(|target_id| connection_id_map.get(target_id))
          .cloned();
      }
    }
    validate_test_assertions(&assertions)
      .map_err(|e| format!("Failed to remap test scenario assertions for '{name}': {e}"))?;
    tx.execute(
      "INSERT INTO workflow_test_scenarios (id, workflow_id, name, description, input_payload, decision_policy, max_steps, assertions, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
      params![
        Uuid::new_v4().to_string(),
        &target_workflow.id,
        name,
        description,
        input_payload,
        decision_policy,
        max_steps,
        serde_json::to_string(&assertions).unwrap_or_else(|_| "[]".to_string()),
        now,
        now
      ],
    )
    .map_err(|e| format!("Failed to copy test scenario: {e}"))?;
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
      upsert_workflow_contract,
      delete_workflow_contract,
      create_subflow_call,
      update_subflow_call,
      delete_subflow_call,
      create_workflow_variable,
      update_workflow_variable,
      delete_workflow_variable,
      create_parameter_mapping,
      update_parameter_mapping,
      delete_parameter_mapping,
      create_test_scenario,
      update_test_scenario,
      delete_test_scenario,
      export_workflow_json,
      import_workflow_json,
      reuse_workflow
    ])
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}
