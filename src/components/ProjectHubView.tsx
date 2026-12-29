import { useEffect, useMemo, useState } from "react";
import type { FlowContainer, Project, Workflow } from "../types";
import { Button } from "./Button";
import { Icon, iconForStep } from "./Icon";
import { Menu, MenuItem } from "./Menu";

type HubSort = "updated-desc" | "updated-asc" | "name-asc" | "name-desc";

const FAVORITES_KEY = "projectHubFavorites";
const PREVIEW_STEPS = 4;

function readFavorites(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(FAVORITES_KEY) ?? "[]") as unknown;
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function editedLabel(seconds: number): string {
  if (!seconds) {
    return "Not edited yet";
  }
  const date = new Date(seconds * 1000);
  const startOfToday = new Date().setHours(0, 0, 0, 0);
  if (date.getTime() >= startOfToday) {
    return "Edited today";
  }
  if (date.getTime() >= startOfToday - 86_400_000) {
    return "Edited yesterday";
  }
  const year = date.getFullYear() === new Date().getFullYear() ? undefined : "numeric";
  return `Edited ${date.toLocaleDateString("en-GB", { day: "numeric", month: "long", year })}`;
}

interface ProjectHubViewProps {
  projects: Project[];
  workflows: Workflow[];
  containers: FlowContainer[];
  onCreateProject: () => void;
  onOpenProject: (projectId: string) => void;
  onEditProject: (project: Project) => void;
  onDeleteProject: (project: Project) => void;
  onSettings: () => void;
}

export function ProjectHubView({
  projects,
  workflows,
  containers,
  onCreateProject,
  onOpenProject,
  onEditProject,
  onDeleteProject,
  onSettings,
}: ProjectHubViewProps) {
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<HubSort>("updated-desc");
  const [favorites, setFavorites] = useState<string[]>(readFavorites);

  useEffect(() => {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(favorites));
  }, [favorites]);

  const cards = useMemo(() => {
    const stepsByWorkflow = new Map<string, FlowContainer[]>();
    for (const container of containers) {
      stepsByWorkflow.set(container.workflowId, [...(stepsByWorkflow.get(container.workflowId) ?? []), container]);
    }
    return projects.map((project) => {
      const maps = workflows.filter((workflow) => workflow.projectId === project.id);
      const steps = maps.flatMap((map) => stepsByWorkflow.get(map.id) ?? []);
      const firstMap = maps.map((map) => stepsByWorkflow.get(map.id) ?? []).find((list) => list.length > 1) ?? steps;
      return {
        project,
        mapCount: maps.length,
        editedAt: Math.max(...[project, ...maps, ...steps].map((item) => Number(item.updatedAt) || 0)),
        preview: [...firstMap].sort((a, b) => a.positionIndex - b.positionIndex).slice(0, PREVIEW_STEPS),
      };
    });
  }, [projects, workflows, containers]);

  const visibleCards = useMemo(() => {
    const query = search.trim().toLowerCase();
    const byName = (a: Project, b: Project) => a.name.localeCompare(b.name);
    return cards
      .filter(({ project }) => `${project.name} ${project.description ?? ""}`.toLowerCase().includes(query))
      .sort((a, b) => {
        const favorite = Number(favorites.includes(b.project.id)) - Number(favorites.includes(a.project.id));
        if (favorite !== 0) {
          return favorite;
        }
        if (sort === "name-asc") return byName(a.project, b.project);
        if (sort === "name-desc") return byName(b.project, a.project);
        return sort === "updated-asc" ? a.editedAt - b.editedAt : b.editedAt - a.editedAt;
      });
  }, [cards, search, sort, favorites]);

  const toggleFavorite = (projectId: string) =>
    setFavorites((old) => (old.includes(projectId) ? old.filter((id) => id !== projectId) : [...old, projectId]));

  return (
    <main className="hub">
      <div className="hub-inner">
        <header className="hub-head">
          <h1>Projects</h1>
          <div className="actions">
            <Button icon="settings" aria-label="Settings" title="Settings" onClick={onSettings} />
            <Button variant="primary" icon="plus" onClick={onCreateProject}>
              New project
            </Button>
          </div>
        </header>

        {projects.length === 0 ? (
          <div className="hub-empty">
            <h2>No projects yet</h2>
            <p>A project holds the maps of one app or idea.</p>
          </div>
        ) : (
          <>
            <div className="hub-filters">
              <div className="search-field">
                <Icon name="search" />
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search projects"
                  aria-label="Search projects"
                />
              </div>
              <select value={sort} onChange={(event) => setSort(event.target.value as HubSort)} aria-label="Sort projects">
                <option value="updated-desc">Last edited</option>
                <option value="updated-asc">Oldest first</option>
                <option value="name-asc">Name A to Z</option>
                <option value="name-desc">Name Z to A</option>
              </select>
            </div>

            <div className="project-grid">
              {visibleCards.map(({ project, mapCount, editedAt, preview }) => {
                const isFavorite = favorites.includes(project.id);
                return (
                  <article key={project.id} className="project-card">
                    <button type="button" className="project-card-main" onClick={() => onOpenProject(project.id)}>
                      <span className="project-preview" aria-hidden="true">
                        {preview.length > 0 ? (
                          preview.map((step) => (
                            <span key={step.id} className="project-preview-step">
                              <Icon name={iconForStep(step)} size={20} className={`tone-${step.color}`} />
                            </span>
                          ))
                        ) : (
                          <span className="project-preview-step">
                            <Icon name="plus" size={20} />
                          </span>
                        )}
                      </span>
                      <span className="project-card-text">
                        <span className="project-name">
                          {project.name}
                          {isFavorite ? <Icon name="star" className="tone-yellow" /> : null}
                        </span>
                        {project.description ? <span className="project-description">{project.description}</span> : null}
                        <span className="project-meta">{`${mapCount} ${mapCount === 1 ? "map" : "maps"} · ${editedLabel(editedAt)}`}</span>
                      </span>
                    </button>
                    <div className="project-card-menu">
                      <Menu
                        label={`Actions for ${project.name}`}
                        align="end"
                        triggerClassName="btn btn-quiet btn-icon"
                        trigger={<Icon name="more" />}
                      >
                        <MenuItem icon="star" onClick={() => toggleFavorite(project.id)}>
                          {isFavorite ? "Remove from favorites" : "Add to favorites"}
                        </MenuItem>
                        <MenuItem icon="edit" onClick={() => onEditProject(project)}>
                          Edit
                        </MenuItem>
                        <MenuItem icon="trash" danger onClick={() => onDeleteProject(project)}>
                          Delete
                        </MenuItem>
                      </Menu>
                    </div>
                  </article>
                );
              })}
            </div>
            {visibleCards.length === 0 ? <p className="hint">No project matches "{search.trim()}".</p> : null}
          </>
        )}
      </div>
    </main>
  );
}
