import type {
  CSSProperties,
  Dispatch,
  MutableRefObject,
  RefObject,
  SetStateAction,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import { useEffect } from "react";
import type {
  ContainerColor,
  ContainerInput,
  ContainerType,
  FlowContainer,
  Workflow,
} from "../types";
import { Button } from "./Button";

type PanelSection = "container" | "danger";
type MobileEditorPanel = "left" | "canvas" | "right";

interface PositionedNode {
  container: FlowContainer;
  x: number;
  y: number;
  seeded: boolean;
}

interface CanvasEdge {
  id: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  controlFlowType: string;
  label: string | null;
}

interface CanvasMergeJunction {
  id: string;
  targetContainerId: string;
  x: number;
  y: number;
  mergeLogicType: "AND" | "OR" | "XOR" | "MIXED";
  label: string;
  incomingCount: number;
  explicit: boolean;
}

interface ConnectionDragPreview {
  fromContainerId: string;
  outputPort: "default" | "true" | "false";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  targetContainerId: string | null;
}

interface MiniMapNode {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  selected: boolean;
}

interface MiniMapViewport {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface WorkflowEditorViewProps {
  layoutClass: string;
  leftCollapsed: boolean;
  rightCollapsed: boolean;
  mobilePanel: MobileEditorPanel;
  openSections: Record<PanelSection, boolean>;
  selectedWorkflow: Workflow | null;
  selectedWorkflowId: string;
  selectedContainerId: string;
  selectedProjectId: string;
  workflowsInProject: Workflow[];
  containersInWorkflow: FlowContainer[];
  containerDraft: ContainerInput;
  positionedNodes: PositionedNode[];
  nodePositionOverrides: Record<string, { x: number; y: number }>;
  canvasStageSize: { width: number; height: number };
  visibleContainerCount: number;
  childMap: Map<string | null, FlowContainer[]>;
  collapsedContainerIds: Set<string>;
  canvasScaleStyle: CSSProperties;
  canvasViewportRef: RefObject<HTMLDivElement | null>;
  stageRef: RefObject<HTMLDivElement | null>;
  nodeRefs: MutableRefObject<Record<string, HTMLDivElement | null>>;
  canvasEdges: CanvasEdge[];
  canvasMergeJunctions: CanvasMergeJunction[];
  miniMapNodes: MiniMapNode[];
  miniMapViewport: MiniMapViewport | null;
  miniMapVisible: boolean;
  connectionDragPreview: ConnectionDragPreview | null;
  hoveredConnectionId: string | null;
  isStartContainerSelected: boolean;
  containerTypes: ContainerType[];
  flowControlTypes: ContainerType[];
  stepContainerTypes: ContainerType[];
  flowNodeLabels: Record<ContainerType, string>;
  containerColors: ContainerColor[];
  colorMeanings: Record<ContainerColor, string>;
  renderEdgePath: (edge: CanvasEdge) => string;
  setSelectedWorkflowId: (workflowId: string) => void;
  setWorkflowName: (name: string) => void;
  setWorkflowDescription: (description: string) => void;
  workflowName: string;
  workflowDescription: string;
  setContainerDraft: Dispatch<SetStateAction<ContainerInput>>;
  onToggleLeftCollapsed: () => void;
  onToggleRightCollapsed: () => void;
  onMobilePanelChange: (panel: MobileEditorPanel) => void;
  onUpsertWorkflow: () => void;
  onRemoveWorkflow: () => void;
  onToggleSection: (section: PanelSection) => void;
  onUpsertContainer: () => void;
  onRemoveContainer: () => void;
  onDeleteConnection: (connectionId: string) => void;
  onConnectionHoverChange: (connectionId: string | null) => void;
  onDuplicateContainer: () => void;
  onToggleCollapse: (containerId: string) => void;
  onOpenContainerContextMenu: (containerId: string, x: number, y: number) => void;
  onOpenConnectionContextMenu: (connectionId: string, x: number, y: number) => void;
  onStartConnectionDrag: (
    fromContainerId: string,
    clientX: number,
    clientY: number,
    outputPort?: "default" | "true" | "false",
  ) => void;
  onStartNodeDrag: (containerId: string, clientX: number, clientY: number) => void;
  onNodeClick: (containerId: string) => void;
  onCreateNodeAtPosition: (containerType: ContainerType, clientX: number, clientY: number) => void;
  onAutoArrange: () => void;
  onUpdateConnectionDrag: (clientX: number, clientY: number, targetContainerId: string | null) => void;
  onCompleteConnectionDrag: (targetContainerId: string | null) => void;
  isConnectionTargetValid: (fromContainerId: string, toContainerId: string) => boolean;
  onOpenCreateWorkflowModal: () => void;
  onOpenCreatePanelModal: () => void;
  onOpenCreateConnectionModal: () => void;
  onToggleMiniMap: () => void;
  onMiniMapPan: (x: number, y: number) => void;
  onStartCanvasPan: (clientX: number, clientY: number) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onFitToView: () => void;
  zoomPercent: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  saveState: "saving" | "saved" | "error";
  lastSavedAt: number | null;
}

const colorClass = (color: ContainerColor) => `node node-${color}`;

const paletteColorForType = (type: ContainerType): ContainerColor => {
  if (type === "decision" || type === "split" || type === "if_else") return "yellow";
  if (type === "input") return "green";
  if (type === "output" || type === "combine") return "purple";
  if (type === "external" || type === "multi_split") return "orange";
  if (type === "end") return "red";
  if (type === "group") return "gray";
  return "blue";
};

const isFlowControlType = (type: ContainerType) =>
  type === "split" || type === "combine" || type === "if_else" || type === "multi_split" || type === "end";

export function WorkflowEditorView(props: WorkflowEditorViewProps) {
  const {
    layoutClass,
    leftCollapsed,
    rightCollapsed,
    mobilePanel,
    openSections,
    selectedWorkflow,
    selectedWorkflowId,
    selectedContainerId,
    selectedProjectId,
    workflowsInProject,
    containersInWorkflow,
    containerDraft,
    positionedNodes,
    nodePositionOverrides,
    canvasStageSize,
    visibleContainerCount,
    childMap,
    collapsedContainerIds,
    canvasScaleStyle,
    canvasViewportRef,
    stageRef,
    nodeRefs,
    canvasEdges,
    canvasMergeJunctions,
    miniMapNodes,
    miniMapViewport,
    miniMapVisible,
    connectionDragPreview,
    hoveredConnectionId,
    isStartContainerSelected,
    containerTypes,
    flowControlTypes,
    stepContainerTypes,
    flowNodeLabels,
    containerColors,
    colorMeanings,
    renderEdgePath,
    setSelectedWorkflowId,
    setWorkflowName,
    setWorkflowDescription,
    workflowName,
    workflowDescription,
    setContainerDraft,
    onToggleLeftCollapsed,
    onToggleRightCollapsed,
    onMobilePanelChange,
    onUpsertWorkflow,
    onRemoveWorkflow,
    onToggleSection,
    onUpsertContainer,
    onRemoveContainer,
    onDeleteConnection,
    onConnectionHoverChange,
    onDuplicateContainer,
    onToggleCollapse,
    onOpenContainerContextMenu,
    onOpenConnectionContextMenu,
    onStartConnectionDrag,
    onStartNodeDrag,
    onNodeClick,
    onCreateNodeAtPosition,
    onAutoArrange,
    onUpdateConnectionDrag,
    onCompleteConnectionDrag,
    isConnectionTargetValid,
    onOpenCreateWorkflowModal,
    onOpenCreatePanelModal,
    onOpenCreateConnectionModal,
    onToggleMiniMap,
    onMiniMapPan,
    onStartCanvasPan,
    canUndo,
    canRedo,
    onUndo,
    onRedo,
    onFitToView,
    zoomPercent,
    onZoomIn,
    onZoomOut,
    saveState,
    lastSavedAt,
  } = props;

  const saveStatusLabel =
    saveState === "saving" ? "Saving..." : saveState === "error" ? "Save failed" : lastSavedAt ? "Saved" : "Not saved";

  const miniMapPadding = 8;
  const miniMapWidth = 200;
  const miniMapHeight = 132;
  const miniMapBounds = (() => {
    if (miniMapNodes.length === 0) {
      return null;
    }
    let minX = miniMapNodes[0].x;
    let minY = miniMapNodes[0].y;
    let maxX = miniMapNodes[0].x + miniMapNodes[0].width;
    let maxY = miniMapNodes[0].y + miniMapNodes[0].height;
    for (const node of miniMapNodes) {
      minX = Math.min(minX, node.x);
      minY = Math.min(minY, node.y);
      maxX = Math.max(maxX, node.x + node.width);
      maxY = Math.max(maxY, node.y + node.height);
    }
    return {
      minX,
      minY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
    };
  })();

  const miniMapScale =
    miniMapBounds == null
      ? 1
      : Math.min(
          (miniMapWidth - miniMapPadding * 2) / miniMapBounds.width,
          (miniMapHeight - miniMapPadding * 2) / miniMapBounds.height,
        );

  const toMiniMapX = (x: number) =>
    miniMapBounds == null ? 0 : miniMapPadding + (x - miniMapBounds.minX) * miniMapScale;
  const toMiniMapY = (y: number) =>
    miniMapBounds == null ? 0 : miniMapPadding + (y - miniMapBounds.minY) * miniMapScale;

  const fromMiniMapPosition = (x: number, y: number) => {
    if (miniMapBounds == null) {
      return { x: 0, y: 0 };
    }
    return {
      x: (x - miniMapPadding) / miniMapScale + miniMapBounds.minX,
      y: (y - miniMapPadding) / miniMapScale + miniMapBounds.minY,
    };
  };

  useEffect(() => {
    if (!connectionDragPreview) {
      return;
    }
    const onPointerMove = (event: PointerEvent) => {
      onUpdateConnectionDrag(event.clientX, event.clientY, null);
    };
    const onPointerUp = () => {
      onCompleteConnectionDrag(null);
    };
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };
  }, [connectionDragPreview, onCompleteConnectionDrag, onUpdateConnectionDrag]);

  const handleOutputAnchorDown = (
    containerId: string,
    outputPort: "default" | "true" | "false",
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    onStartConnectionDrag(containerId, event.clientX, event.clientY, outputPort);
  };

  const handleContainerContextMenu = (containerId: string, event: ReactMouseEvent) => {
    event.preventDefault();
    onOpenContainerContextMenu(containerId, event.clientX, event.clientY);
  };

  const handleConnectionContextMenu = (connectionId: string, event: ReactMouseEvent) => {
    event.preventDefault();
    onOpenConnectionContextMenu(connectionId, event.clientX, event.clientY);
  };

  const handleInputAnchorEnter = (containerId: string, event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!connectionDragPreview) {
      return;
    }
    const isValid = isConnectionTargetValid(connectionDragPreview.fromContainerId, containerId);
    onUpdateConnectionDrag(event.clientX, event.clientY, isValid ? containerId : null);
  };

  const handleInputAnchorLeave = (containerId: string, event: ReactPointerEvent<HTMLButtonElement>) => {
    if (connectionDragPreview?.targetContainerId !== containerId) {
      return;
    }
    onUpdateConnectionDrag(event.clientX, event.clientY, null);
  };

  const handleInputAnchorUp = (containerId: string, event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!connectionDragPreview) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    onUpdateConnectionDrag(event.clientX, event.clientY, containerId);
    onCompleteConnectionDrag(containerId);
  };

  return (
    <main className={`${layoutClass} mobile-panel-${mobilePanel}`}>
      <div className="mobile-panel-switcher" role="tablist" aria-label="Editor panels">
        <Button
          variant="ghost"
          fullWidth
          role="tab"
          aria-selected={mobilePanel === "left"}
          className={mobilePanel === "left" ? "is-active" : ""}
          onClick={() => onMobilePanelChange("left")}
        >
          Workflows
        </Button>
        <Button
          variant="ghost"
          fullWidth
          role="tab"
          aria-selected={mobilePanel === "canvas"}
          className={mobilePanel === "canvas" ? "is-active" : ""}
          onClick={() => onMobilePanelChange("canvas")}
        >
          Canvas
        </Button>
        <Button
          variant="ghost"
          fullWidth
          role="tab"
          aria-selected={mobilePanel === "right"}
          className={mobilePanel === "right" ? "is-active" : ""}
          onClick={() => onMobilePanelChange("right")}
        >
          Inspector
        </Button>
      </div>
      <button
        type="button"
        className="panel-handle panel-handle-left"
        onClick={onToggleLeftCollapsed}
        aria-label={leftCollapsed ? "Expand left panel" : "Collapse left panel"}
      >
        <span className="panel-handle-glyph" aria-hidden="true">
          {leftCollapsed ? ">" : "<"}
        </span>
      </button>
      <button
        type="button"
        className="panel-handle panel-handle-right"
        onClick={onToggleRightCollapsed}
        aria-label={rightCollapsed ? "Expand right panel" : "Collapse right panel"}
      >
        <span className="panel-handle-glyph" aria-hidden="true">
          {rightCollapsed ? "<" : ">"}
        </span>
      </button>
      <aside className={`sidebar ${leftCollapsed ? "collapsed" : ""}`}>
        <div className="panel-head">
          <h2>Workflows</h2>
          {!leftCollapsed ? (
            <Button variant="ghost" className="icon-btn" aria-label="Create workflow" onClick={onOpenCreateWorkflowModal}>
              <span className="icon-btn-glyph" aria-hidden="true">
                +
              </span>
            </Button>
          ) : null}
        </div>
        {!leftCollapsed ? (
          <>
            <p className="hint">{`${workflowsInProject.length} workflows in this project`}</p>
            <ul className="pick-list workflow-list">
              {workflowsInProject.map((workflow) => (
                <li key={workflow.id}>
                  <Button
                    variant="unstyled"
                    fullWidth
                    className={`workflow-row ${workflow.id === selectedWorkflowId ? "workflow-active" : ""}`}
                    onClick={() => setSelectedWorkflowId(workflow.id)}
                  >
                    {workflow.name}
                  </Button>
                </li>
              ))}
            </ul>
            {workflowsInProject.length === 0 ? (
              <div className="empty-state compact-empty-state">
                <h3>No workflows yet</h3>
                <p>Create a workflow to unlock the canvas and first container step.</p>
                <Button variant="primary" onClick={onOpenCreateWorkflowModal}>
                  Create Workflow
                </Button>
              </div>
            ) : null}
            <label>
              Name
              <input value={workflowName} onChange={(event) => setWorkflowName(event.target.value)} />
            </label>
            <label>
              Description
              <textarea value={workflowDescription} onChange={(event) => setWorkflowDescription(event.target.value)} />
            </label>
            <div className="actions">
              <Button variant="primary" onClick={onUpsertWorkflow} disabled={!selectedProjectId}>
                {selectedWorkflowId ? "Update Workflow" : "Create Workflow"}
              </Button>
            </div>
          </>
        ) : null}
      </aside>

      <div className="editor-center">
        <section className="canvas-panel">
          {selectedWorkflow ? (
            <div className="canvas-toolbar">
              <div className="node-palette" aria-label="Flow control nodes">
                <span className="node-palette-label">Flow</span>
                {flowControlTypes.map((type) => (
                  <span
                    key={type}
                    className={`node-palette-item node-palette-flow node-${paletteColorForType(type)}`}
                    draggable
                    onDragStart={(event) => {
                      event.dataTransfer.setData("application/x-node-type", type);
                      event.dataTransfer.effectAllowed = "copy";
                    }}
                    title={`Add ${flowNodeLabels[type]} node`}
                  >
                    {flowNodeLabels[type]}
                  </span>
                ))}
              </div>
              <div className="node-palette" aria-label="Step nodes">
                <span className="node-palette-label">Steps</span>
                {stepContainerTypes.map((type) => (
                  <span
                    key={type}
                    className={`node-palette-item node-${paletteColorForType(type)}`}
                    draggable
                    onDragStart={(event) => {
                      event.dataTransfer.setData("application/x-node-type", type);
                      event.dataTransfer.effectAllowed = "copy";
                    }}
                    title={`Add ${flowNodeLabels[type]} node`}
                  >
                    {flowNodeLabels[type]}
                  </span>
                ))}
              </div>
              <Button variant="ghost" className="btn-sm" onClick={onAutoArrange}>
                Auto-arrange
              </Button>
              <Button variant="ghost" className="btn-sm" onClick={onFitToView}>
                Fit
              </Button>
              <Button variant="ghost" className="btn-sm" onClick={onUndo} disabled={!canUndo}>
                Undo
              </Button>
              <Button variant="ghost" className="btn-sm" onClick={onRedo} disabled={!canRedo}>
                Redo
              </Button>
            </div>
          ) : null}
          <div
            className="canvas"
            ref={canvasViewportRef}
            onPointerDown={(event) => {
              if (event.button !== 0 && event.button !== 1) {
                return;
              }
              const target = event.target as HTMLElement;
              if (
                target.closest(".node-wrapper") ||
                target.closest("button") ||
                target.closest(".canvas-toolbar") ||
                target.closest(".edge-layer") ||
                target.closest(".minimap-overlay") ||
                target.closest(".minimap-controls")
              ) {
                return;
              }
              event.preventDefault();
              onStartCanvasPan(event.clientX, event.clientY);
            }}
          >
            <div className="minimap-controls">
              <Button variant="ghost" className="minimap-toggle" onClick={onToggleMiniMap}>
                {miniMapVisible ? "Hide map" : "Show map"}
              </Button>
            </div>
            {miniMapVisible && miniMapBounds ? (
              <div
                className="minimap-overlay"
                onClick={(event) => {
                  const rect = (event.currentTarget as HTMLDivElement).getBoundingClientRect();
                  const mapped = fromMiniMapPosition(event.clientX - rect.left, event.clientY - rect.top);
                  onMiniMapPan(mapped.x, mapped.y);
                }}
                role="presentation"
              >
                {miniMapNodes.map((node) => (
                  <span
                    key={node.id}
                    className={`minimap-node ${node.selected ? "active" : ""}`}
                    style={{
                      left: `${toMiniMapX(node.x)}px`,
                      top: `${toMiniMapY(node.y)}px`,
                      width: `${Math.max(2, node.width * miniMapScale)}px`,
                      height: `${Math.max(2, node.height * miniMapScale)}px`,
                    }}
                  />
                ))}
                {miniMapViewport ? (
                  <span
                    className="minimap-viewport"
                    style={{
                      left: `${toMiniMapX(miniMapViewport.x)}px`,
                      top: `${toMiniMapY(miniMapViewport.y)}px`,
                      width: `${Math.max(8, miniMapViewport.width * miniMapScale)}px`,
                      height: `${Math.max(8, miniMapViewport.height * miniMapScale)}px`,
                    }}
                  />
                ) : null}
              </div>
            ) : null}
            {!selectedWorkflow ? (
              <div className="empty-state">
                <h3>No workflow selected</h3>
                <p>Create a workflow in the left panel, then start adding containers.</p>
                <div className="actions no-margin">
                  <Button variant="primary" onClick={onOpenCreateWorkflowModal}>
                    Create Workflow
                  </Button>
                </div>
              </div>
            ) : null}
            <div className="canvas-zoom-shell" style={canvasScaleStyle}>
              <div
                className="canvas-stage"
                ref={stageRef}
                style={{ width: `${canvasStageSize.width}px`, height: `${canvasStageSize.height}px` }}
              >
                <div
                  className="node-canvas"
                  onDragOver={(event) => {
                    if (event.dataTransfer.types.includes("application/x-node-type")) {
                      event.preventDefault();
                      event.dataTransfer.dropEffect = "copy";
                    }
                  }}
                  onDrop={(event) => {
                    const type = event.dataTransfer.getData("application/x-node-type");
                    if (!type) {
                      return;
                    }
                    event.preventDefault();
                    onCreateNodeAtPosition(type as ContainerType, event.clientX, event.clientY);
                  }}
                >
                  {positionedNodes.map((node) => {
                    const container = node.container;
                    const override = nodePositionOverrides[container.id];
                    const left = override ? override.x : node.x;
                    const top = override ? override.y : node.y;
                    const hasChildren = (childMap.get(container.id)?.length ?? 0) > 0;
                    const collapsed = collapsedContainerIds.has(container.id);
                    const dragSourceTrue =
                      connectionDragPreview?.fromContainerId === container.id &&
                      connectionDragPreview.outputPort === "true";
                    const dragSourceFalse =
                      connectionDragPreview?.fromContainerId === container.id &&
                      connectionDragPreview.outputPort === "false";
                    const dragSourceDefault =
                      connectionDragPreview?.fromContainerId === container.id &&
                      connectionDragPreview.outputPort === "default";
                    const dragTarget = connectionDragPreview?.targetContainerId === container.id;
                    const validTarget = connectionDragPreview
                      ? isConnectionTargetValid(connectionDragPreview.fromContainerId, container.id)
                      : false;
                    return (
                      <div
                        key={container.id}
                        className="node-wrapper"
                        style={{ left: `${left}px`, top: `${top}px` }}
                        ref={(el) => {
                          nodeRefs.current[container.id] = el;
                        }}
                      >
                        <button
                          type="button"
                          className={`node-card ${colorClass(container.color)} ${isFlowControlType(container.containerType) ? "flow-control-node" : ""} ${selectedContainerId === container.id ? "selected-node" : ""}`}
                          onPointerDown={(event) => {
                            if (event.button !== 0) {
                              return;
                            }
                            onStartNodeDrag(container.id, event.clientX, event.clientY);
                          }}
                          onClick={() => onNodeClick(container.id)}
                          onContextMenu={(event) => handleContainerContextMenu(container.id, event)}
                          title={colorMeanings[container.color]}
                          aria-pressed={selectedContainerId === container.id}
                        >
                          <span className="node-header">
                            <span>{container.title}</span>
                            <span className="node-type">{flowNodeLabels[container.containerType] ?? container.containerType}</span>
                          </span>
                          <span className="node-description">{container.description || "No description"}</span>
                          <span className="node-meta">{colorMeanings[container.color]}</span>
                        </button>
                        <button
                          type="button"
                          className={`connection-anchor connection-anchor-input ${dragTarget ? "connection-anchor-target" : ""} ${
                            connectionDragPreview && !validTarget ? "connection-anchor-disabled" : ""
                          }`}
                          onPointerEnter={(event) => handleInputAnchorEnter(container.id, event)}
                          onPointerLeave={(event) => handleInputAnchorLeave(container.id, event)}
                          onPointerUp={(event) => handleInputAnchorUp(container.id, event)}
                          aria-label={`Connect into ${container.title}`}
                        >
                          <span aria-hidden="true">+</span>
                        </button>
                        {container.containerType === "if_else" ? (
                          <>
                            <span className="connection-anchor-port-label connection-anchor-port-label-true">IF</span>
                            <button
                              type="button"
                              className={`connection-anchor connection-anchor-output connection-anchor-output-true ${
                                dragSourceTrue ? "connection-anchor-source" : ""
                              }`}
                              onPointerDown={(event) => handleOutputAnchorDown(container.id, "true", event)}
                              aria-label={`Create IF connection from ${container.title}`}
                            >
                              <span aria-hidden="true">+</span>
                            </button>
                            <span className="connection-anchor-port-label connection-anchor-port-label-false">ELSE</span>
                            <button
                              type="button"
                              className={`connection-anchor connection-anchor-output connection-anchor-output-false ${
                                dragSourceFalse ? "connection-anchor-source" : ""
                              }`}
                              onPointerDown={(event) => handleOutputAnchorDown(container.id, "false", event)}
                              aria-label={`Create ELSE connection from ${container.title}`}
                            >
                              <span aria-hidden="true">+</span>
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className={`connection-anchor connection-anchor-output ${
                              dragSourceDefault ? "connection-anchor-source" : ""
                            }`}
                            onPointerDown={(event) => handleOutputAnchorDown(container.id, "default", event)}
                            aria-label={`Create connection from ${container.title}`}
                          >
                            <span aria-hidden="true">+</span>
                          </button>
                        )}
                        {hasChildren ? (
                          <span className="node-actions">
                            <Button className="small-link" onClick={() => onToggleCollapse(container.id)}>
                              {collapsed ? "Expand group" : "Collapse group"}
                            </Button>
                          </span>
                        ) : null}
                      </div>
                    );
                  })}
                  {selectedWorkflow && visibleContainerCount === 0 ? (
                    <div className="empty-state compact compact-empty-state">
                      <h3>Empty workflow</h3>
                      <p>Add your first step from the canvas or Container Details.</p>
                      <Button variant="primary" onClick={onOpenCreatePanelModal}>
                        Add First Container
                      </Button>
                    </div>
                  ) : null}
                </div>
                <svg className="edge-layer" xmlns="http://www.w3.org/2000/svg">
                  <defs>
                    <marker id="arrow" markerWidth="10" markerHeight="10" refX="9" refY="5" orient="auto" markerUnits="strokeWidth">
                      <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--edge-arrow-color)" />
                    </marker>
                  </defs>
                  {canvasEdges.map((edge) => {
                    const lx = (edge.x1 + edge.x2) / 2;
                    const ly = (edge.y1 + edge.y2) / 2;
                    const isHovered = hoveredConnectionId === edge.id;
                    const labelText = (edge.label ?? "").trim() || edge.controlFlowType;
                    const labelLower = labelText.toLowerCase();
                    const branchTone =
                      labelLower === "if" || labelLower === "yes" || labelLower === "true" || labelLower === "success"
                        ? "edge-label-branch-positive"
                        : labelLower === "else" || labelLower === "no" || labelLower === "false" || labelLower === "failure"
                          ? "edge-label-branch-negative"
                          : "";
                    const labelWidth = Math.max(28, labelText.length * 7.2 + 12);
                    return (
                      <g
                        key={edge.id}
                        className="edge-hover-group"
                        onPointerEnter={() => onConnectionHoverChange(edge.id)}
                        onPointerLeave={() => onConnectionHoverChange(null)}
                      >
                        <path
                          className="edge-action-target"
                          d={renderEdgePath(edge)}
                          onContextMenu={(event) => handleConnectionContextMenu(edge.id, event)}
                          aria-label="Connection"
                        />
                        <path
                          className={`edge-path ${isHovered ? "edge-path-active" : ""}`}
                          d={renderEdgePath(edge)}
                          markerEnd="url(#arrow)"
                          pointerEvents="none"
                        />
                        {labelText ? (
                          <g pointerEvents="none">
                            <rect
                              className="edge-label-bg"
                              x={lx - labelWidth / 2}
                              y={ly - 18}
                              width={labelWidth}
                              height={18}
                              rx={4}
                            />
                            <text
                              x={lx}
                              y={ly - 9}
                              className={`edge-label ${branchTone} ${isHovered ? "edge-label-active" : ""}`}
                            >
                              {labelText}
                            </text>
                          </g>
                        ) : null}
                        {isHovered ? (
                          <g
                            className="edge-delete-control"
                            transform={`translate(${lx}, ${ly})`}
                            onPointerDown={(event) => {
                              event.stopPropagation();
                            }}
                            onClick={(event) => {
                              event.stopPropagation();
                              onDeleteConnection(edge.id);
                            }}
                            role="button"
                            aria-label="Delete connection"
                          >
                            <circle className="edge-delete-circle" r={11} />
                            <text className="edge-delete-glyph" y={4}>
                              ×
                            </text>
                          </g>
                        ) : null}
                      </g>
                    );
                  })}
                  {connectionDragPreview ? (
                    <path
                      className="edge-path edge-path-preview"
                      d={renderEdgePath({
                        id: "preview",
                        x1: connectionDragPreview.x1,
                        y1: connectionDragPreview.y1,
                        x2: connectionDragPreview.x2,
                        y2: connectionDragPreview.y2,
                        controlFlowType: "THEN",
                        label: null,
                      })}
                      pointerEvents="none"
                    />
                  ) : null}
                  {canvasMergeJunctions.map((junction) => (
                    <g key={junction.id} pointerEvents="none">
                      <circle
                        className={`merge-junction ${junction.explicit ? "merge-junction-explicit" : "merge-junction-virtual"}`}
                        cx={junction.x}
                        cy={junction.y}
                        r={9}
                      />
                      <text x={junction.x} y={junction.y - 14} className="merge-junction-label">
                        {junction.label}
                      </text>
                      <text x={junction.x} y={junction.y + 4} className="merge-junction-count">
                        {junction.incomingCount}
                      </text>
                    </g>
                  ))}
                </svg>
              </div>
            </div>
          </div>
          <div className="editor-status-bar" aria-label="Editor status">
            <div className="editor-status-bar-group">
              <span className={`save-state-pill save-state-${saveState}`}>{saveStatusLabel}</span>
            </div>
            <div className="editor-status-bar-group">
              <Button variant="ghost" className="btn-sm" onClick={onZoomOut} aria-label="Zoom out">
                −
              </Button>
              <span>{`${zoomPercent}%`}</span>
              <Button variant="ghost" className="btn-sm" onClick={onZoomIn} aria-label="Zoom in">
                +
              </Button>
            </div>
          </div>
        </section>
      </div>

      <aside className={`details-panel ${rightCollapsed ? "collapsed" : ""}`}>
        <div className="panel-head">
          <h2>Inspector</h2>
        </div>
        {!rightCollapsed ? (
          <>
            <section className="accordion">
              <div className="accordion-head-row">
                <Button
                  variant="unstyled"
                  className="accordion-head"
                  aria-expanded={openSections.container}
                  aria-controls="container-panel"
                  onClick={() => onToggleSection("container")}
                >
                  Container Details
                </Button>
                <Button
                  variant="ghost"
                  className="icon-btn accordion-icon-btn"
                  aria-label="Create panel"
                  onClick={onOpenCreatePanelModal}
                >
                  <span className="icon-btn-glyph" aria-hidden="true">
                    +
                  </span>
                </Button>
              </div>
              {openSections.container ? (
                <div className="accordion-body" id="container-panel">
                  <p className="hint">Select a card in canvas or create a new container.</p>
                  {isStartContainerSelected ? (
                    <p className="hint">START container is fixed at the top and only serves as workflow entry.</p>
                  ) : null}
                  <div className="quick-action-row" aria-label="Selection quick actions">
                    <Button variant="secondary" onClick={onOpenCreateConnectionModal} disabled={!selectedWorkflowId}>
                      Connect
                    </Button>
                    <Button variant="secondary" onClick={onDuplicateContainer} disabled={!selectedContainerId || isStartContainerSelected}>
                      Duplicate
                    </Button>
                  </div>
                  <label>
                    Title
                    <input
                      value={containerDraft.title}
                      onChange={(event) => setContainerDraft((old) => ({ ...old, title: event.target.value }))}
                      disabled={!selectedWorkflowId || isStartContainerSelected}
                    />
                  </label>
                  <label>
                    Description
                    <textarea
                      value={containerDraft.description}
                      onChange={(event) => setContainerDraft((old) => ({ ...old, description: event.target.value }))}
                      disabled={!selectedWorkflowId || isStartContainerSelected}
                    />
                  </label>
                  <label>
                    Type
                    <select
                      value={containerDraft.containerType}
                      onChange={(event) =>
                        setContainerDraft((old) => ({ ...old, containerType: event.target.value as ContainerType }))
                      }
                      disabled={!selectedWorkflowId || isStartContainerSelected}
                    >
                      {containerTypes.map((typeValue) => (
                        <option key={typeValue} value={typeValue}>
                          {typeValue}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Color
                    <select
                      value={containerDraft.color}
                      onChange={(event) =>
                        setContainerDraft((old) => ({ ...old, color: event.target.value as ContainerColor }))
                      }
                      disabled={!selectedWorkflowId || isStartContainerSelected}
                    >
                      {containerColors.map((colorValue) => (
                        <option key={colorValue} value={colorValue}>
                          {colorValue} - {colorMeanings[colorValue]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Parent Container
                    <select
                      value={containerDraft.parentContainerId ?? ""}
                      onChange={(event) =>
                        setContainerDraft((old) => ({ ...old, parentContainerId: event.target.value || null }))
                      }
                      disabled={!selectedWorkflowId || isStartContainerSelected}
                    >
                      <option value="">None (root)</option>
                      {containersInWorkflow
                        .filter((container) => container.id !== selectedContainerId)
                        .map((container) => (
                          <option key={container.id} value={container.id}>
                            {container.title}
                          </option>
                        ))}
                    </select>
                  </label>
                  <div className="actions">
                    <Button variant="primary" onClick={onUpsertContainer} disabled={!selectedWorkflowId || isStartContainerSelected}>
                      {selectedContainerId ? "Update Container" : "Add Container"}
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={onDuplicateContainer}
                      disabled={!selectedContainerId || isStartContainerSelected}
                    >
                      Duplicate
                    </Button>
                    <Button variant="danger" onClick={onRemoveContainer} disabled={!selectedContainerId || isStartContainerSelected}>
                      Delete Container
                    </Button>
                  </div>
                </div>
              ) : null}
            </section>

            <section className="accordion">
              <Button
                variant="unstyled"
                className="accordion-head danger-label"
                aria-expanded={openSections.danger}
                aria-controls="danger-panel"
                onClick={() => onToggleSection("danger")}
              >
                Danger Zone
              </Button>
              {openSections.danger ? (
                <div className="accordion-body" id="danger-panel">
                  <p className="hint">Deleting a workflow requires typing a random 5-digit code.</p>
                  <Button variant="danger" onClick={onRemoveWorkflow} disabled={!selectedWorkflowId}>
                    Delete Selected Workflow
                  </Button>
                </div>
              ) : null}
            </section>
          </>
        ) : null}
      </aside>
    </main>
  );
}
