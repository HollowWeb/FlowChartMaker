PRAGMA foreign_keys = ON;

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
