import { useEffect, useMemo, useRef, useState } from "react";
import type { Project, Workflow } from "../types";
import { Button } from "./Button";

type HubSort = "updated-desc" | "updated-asc" | "name-asc" | "name-desc";
type HubViewMode = "grid" | "list";

const FAVORITES_KEY = "projectHubFavorites";
const RECENT_KEY = "projectHubRecent";
const VIEW_MODE_KEY = "projectHubViewMode";

function readIdList(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function writeIdList(key: string, ids: string[]) {
  localStorage.setItem(key, JSON.stringify(ids));
}

interface ProjectHubViewProps {
  projects: Project[];
  workflows: Workflow[];
  selectedProjectId: string;
  totalProjectCount: number;
  totalWorkflowCount: number;
  totalContainerCount: number;
  onboardingVisible: boolean;
  onboardingSteps: Array<{ label: string; done: boolean }>;
  onCreateProject: () => void;
  onCreateProjectFromTemplate: () => void;
  onSkipOnboarding: () => void;
  onOpenProject: (projectId: string) => void;
  onEditProject: (project: Project) => void;
  onDeleteProject: (project: Project) => void;
}

export function ProjectHubView({
  projects,
  workflows,
  selectedProjectId,
  totalProjectCount,
  totalWorkflowCount,
  totalContainerCount,
  onboardingVisible,
  onboardingSteps,
  onCreateProject,
  onCreateProjectFromTemplate,
  onSkipOnboarding,
  onOpenProject,
  onEditProject,
  onDeleteProject,
}: ProjectHubViewProps) {
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<HubSort>("updated-desc");
  const [viewMode, setViewMode] = useState<HubViewMode>(() => {
    const stored = localStorage.getItem(VIEW_MODE_KEY);
    return stored === "list" ? "list" : "grid";
  });
  const [favorites, setFavorites] = useState<string[]>(() => readIdList(FAVORITES_KEY));
  const [recentIds, setRecentIds] = useState<string[]>(() => readIdList(RECENT_KEY));
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    localStorage.setItem(VIEW_MODE_KEY, viewMode);
  }, [viewMode]);

  useEffect(() => {
    writeIdList(FAVORITES_KEY, favorites);
  }, [favorites]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!menuRef.current || menuRef.current.contains(event.target as Node)) {
        return;
      }
      setMenuOpenId(null);
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, []);

  const workflowCountByProject = useMemo(() => {
    const counts = new Map<string, number>();
    for (const workflow of workflows) {
      counts.set(workflow.projectId, (counts.get(workflow.projectId) ?? 0) + 1);
    }
    return counts;
  }, [workflows]);

  const filteredProjects = useMemo(() => {
    const query = search.trim().toLowerCase();
    const list = projects.filter((project) => {
      if (!query) {
        return true;
      }
      return (
        project.name.toLowerCase().includes(query) ||
        (project.description ?? "").toLowerCase().includes(query)
      );
    });

    const favoriteSet = new Set(favorites);
    list.sort((a, b) => {
      const aFav = favoriteSet.has(a.id) ? 1 : 0;
      const bFav = favoriteSet.has(b.id) ? 1 : 0;
      if (aFav !== bFav) {
        return bFav - aFav;
      }
      if (sort === "name-asc") {
        return a.name.localeCompare(b.name);
      }
      if (sort === "name-desc") {
        return b.name.localeCompare(a.name);
      }
      const aTime = Number(a.updatedAt) || 0;
      const bTime = Number(b.updatedAt) || 0;
      return sort === "updated-asc" ? aTime - bTime : bTime - aTime;
    });
    return list;
  }, [projects, search, sort, favorites]);

  const recentProjects = useMemo(() => {
    return recentIds
      .map((id) => projects.find((project) => project.id === id))
      .filter((project): project is Project => Boolean(project))
      .slice(0, 6);
  }, [recentIds, projects]);

  const openProject = (projectId: string) => {
    const nextRecent = [projectId, ...recentIds.filter((id) => id !== projectId)].slice(0, 12);
    setRecentIds(nextRecent);
    writeIdList(RECENT_KEY, nextRecent);
    onOpenProject(projectId);
  };

  const toggleFavorite = (projectId: string) => {
    setFavorites((previous) =>
      previous.includes(projectId) ? previous.filter((id) => id !== projectId) : [...previous, projectId],
    );
  };

  return (
    <main className="project-hub">
      {onboardingVisible ? (
        <section className="hub-card full-width onboarding-card">
          <div>
            <p className="eyebrow">First success guide</p>
            <h2>Build your first workflow in under a minute</h2>
            <p className="hint">
              Start from a practical template, open the generated workflow, then add one panel and one connection to make it
              your own.
            </p>
          </div>
          <ol className="onboarding-steps">
            {onboardingSteps.map((step) => (
              <li key={step.label} className={step.done ? "onboarding-step-done" : ""}>
                <span aria-hidden="true">{step.done ? "Done" : "Next"}</span>
                {step.label}
              </li>
            ))}
          </ol>
          <div className="actions no-margin">
            <Button variant="primary" onClick={onCreateProjectFromTemplate}>
              Start with Template
            </Button>
            <Button variant="secondary" onClick={onCreateProject}>
              Blank Project
            </Button>
            <Button variant="ghost" onClick={onSkipOnboarding}>
              Skip
            </Button>
          </div>
        </section>
      ) : null}

      <section className="hub-card full-width project-dashboard">
        <div className="hub-toolbar">
          <div className="hub-toolbar-title">
            <h2>Projects</h2>
            <div className="stat-row no-margin">
              <span>{`${totalProjectCount} projects`}</span>
              <span>{`${totalWorkflowCount} workflows`}</span>
              <span>{`${totalContainerCount} containers`}</span>
            </div>
          </div>
          <div className="hub-toolbar-actions">
            <Button variant="primary" onClick={onCreateProject}>
              + New project
            </Button>
            <Button variant="secondary" onClick={onCreateProjectFromTemplate}>
              Start with Template
            </Button>
          </div>
        </div>

        <div className="hub-filters">
          <label className="hub-search">
            <span className="visually-hidden">Search projects</span>
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search projects..."
            />
          </label>
          <label>
            Sort
            <select value={sort} onChange={(event) => setSort(event.target.value as HubSort)}>
              <option value="updated-desc">Last modified</option>
              <option value="updated-asc">Oldest first</option>
              <option value="name-asc">Name A–Z</option>
              <option value="name-desc">Name Z–A</option>
            </select>
          </label>
          <div className="hub-view-toggle" role="group" aria-label="Project view mode">
            <Button
              variant="ghost"
              className={viewMode === "grid" ? "is-active" : ""}
              aria-pressed={viewMode === "grid"}
              onClick={() => setViewMode("grid")}
            >
              Grid
            </Button>
            <Button
              variant="ghost"
              className={viewMode === "list" ? "is-active" : ""}
              aria-pressed={viewMode === "list"}
              onClick={() => setViewMode("list")}
            >
              List
            </Button>
          </div>
        </div>

        {recentProjects.length > 0 ? (
          <div className="hub-recent">
            <p className="eyebrow">Recent</p>
            <div className="hub-recent-row">
              {recentProjects.map((project) => (
                <Button key={project.id} variant="ghost" className="hub-recent-chip" onClick={() => openProject(project.id)}>
                  {project.name}
                </Button>
              ))}
            </div>
          </div>
        ) : null}

        <div className={`project-grid project-grid-${viewMode}`}>
          {filteredProjects.map((project) => {
            const workflowCount = workflowCountByProject.get(project.id) ?? 0;
            const isSelected = project.id === selectedProjectId;
            const isFavorite = favorites.includes(project.id);
            const menuOpen = menuOpenId === project.id;
            return (
              <article
                key={project.id}
                className={`project-item ${viewMode === "list" ? "project-item-list" : ""} ${isSelected ? "selected-project" : ""}`}
              >
                <button type="button" className="project-card-main" onClick={() => openProject(project.id)}>
                  <div className="project-preview" aria-hidden="true">
                    <span className="project-preview-node start" />
                    <span className="project-preview-edge" />
                    <span className="project-preview-node mid" />
                    <span className="project-preview-edge" />
                    <span className="project-preview-node end" />
                    <span className="project-preview-count">{workflowCount}</span>
                  </div>
                  <div className="project-card-body">
                    <h3>
                      {isFavorite ? <span className="project-favorite-mark" aria-hidden="true">★ </span> : null}
                      {project.name}
                    </h3>
                    <p className="hint">{project.description || "No description yet."}</p>
                    <div className="stat-row no-margin">
                      <span>{`${workflowCount} workflows`}</span>
                      <span>{`Updated ${new Date(Number(project.updatedAt) * 1000).toLocaleDateString()}`}</span>
                    </div>
                  </div>
                </button>
                <div className="project-card-menu" ref={menuOpen ? menuRef : undefined}>
                  <Button
                    variant="ghost"
                    iconOnly
                    className="project-menu-trigger"
                    aria-label={`Project actions for ${project.name}`}
                    aria-expanded={menuOpen}
                    onClick={(event) => {
                      event.stopPropagation();
                      setMenuOpenId(menuOpen ? null : project.id);
                    }}
                  >
                    ⋯
                  </Button>
                  {menuOpen ? (
                    <div className="project-menu" role="menu">
                      <Button
                        variant="ghost"
                        role="menuitem"
                        fullWidth
                        align="start"
                        onClick={() => {
                          setMenuOpenId(null);
                          toggleFavorite(project.id);
                        }}
                      >
                        {isFavorite ? "Remove favorite" : "Favorite"}
                      </Button>
                      <Button
                        variant="ghost"
                        role="menuitem"
                        fullWidth
                        align="start"
                        onClick={() => {
                          setMenuOpenId(null);
                          onEditProject(project);
                        }}
                      >
                        Edit
                      </Button>
                      <Button
                        variant="danger"
                        role="menuitem"
                        fullWidth
                        align="start"
                        onClick={() => {
                          setMenuOpenId(null);
                          onDeleteProject(project);
                        }}
                      >
                        Delete
                      </Button>
                    </div>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>

        {projects.length === 0 ? (
          <div className="empty-state compact-empty-state">
            <h3>No projects yet</h3>
            <p>Create your first project from a template or start with a blank workspace.</p>
            <div className="actions no-margin">
              <Button variant="primary" onClick={onCreateProjectFromTemplate}>
                Start with Template
              </Button>
              <Button variant="secondary" onClick={onCreateProject}>
                Blank Project
              </Button>
            </div>
          </div>
        ) : null}

        {projects.length > 0 && filteredProjects.length === 0 ? (
          <div className="empty-state compact-empty-state">
            <h3>No matching projects</h3>
            <p>Try a different search or sort option.</p>
          </div>
        ) : null}
      </section>
    </main>
  );
}
