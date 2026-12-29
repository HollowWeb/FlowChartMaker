import type {
  CSSProperties,
  Dispatch,
  MutableRefObject,
  RefObject,
  SetStateAction,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import { useEffect, type ReactNode } from "react";
import type { ContainerColor, ContainerInput, ContainerType, ControlFlowType, FlowConnection, FlowContainer, Workflow } from "../types";
import { Button } from "./Button";
import { edgeLabelText, edgeLabelWidth } from "../lib/connections";
import { ARROW_LENGTH, previewPath } from "../lib/flowLayout";
import { openedMapOf, type Finding } from "../lib/mapChecks";
import { ConnectionForm, type ConnectionDraft } from "./ConnectionForm";
import { Icon, iconForConnection, iconForStep, iconForType, isStartStep } from "./Icon";
import { Menu, MenuItem } from "./Menu";
import { FindingIcon } from "./SidePanel";
import { StepForm } from "./StepForm";

interface PositionedNode {
  container: FlowContainer;
  x: number;
  y: number;
  seeded: boolean;
}

interface CanvasEdge {
  id: string;
  from: string;
  to: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  labelWidth?: number;
  controlFlowType: ControlFlowType;
  label: string | null;
  path: string;
  labelX: number;
  labelY: number;
  labelMaxWidth: number;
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
  selectedWorkflow: Workflow | null;
  selectedStep: FlowContainer | null;
  isStartSelected: boolean;
  newStepId: string | null;
  stepIsDirty: boolean;
  containersInWorkflow: FlowContainer[];
  containerDraft: ContainerInput;
  setContainerDraft: Dispatch<SetStateAction<ContainerInput>>;
  positionedNodes: PositionedNode[];
  nodePositionOverrides: Record<string, { x: number; y: number }>;
  canvasStageSize: { width: number; height: number };
  childMap: Map<string | null, FlowContainer[]>;
  collapsedContainerIds: Set<string>;
  canvasScaleStyle: CSSProperties;
  canvasViewportRef: RefObject<HTMLDivElement | null>;
  stageRef: RefObject<HTMLDivElement | null>;
  bottomBarRef: RefObject<HTMLDivElement | null>;
  nodeRefs: MutableRefObject<Record<string, HTMLDivElement | null>>;
  canvasEdges: CanvasEdge[];
  canvasMergeJunctions: CanvasMergeJunction[];
  miniMapNodes: MiniMapNode[];
  miniMapViewport: MiniMapViewport | null;
  miniMapVisible: boolean;
  connectionDragPreview: ConnectionDragPreview | null;
  hoveredConnectionId: string | null;
  selectedConnection: FlowConnection | null;
  connectionIsDirty: boolean;
  connectionDraft: ConnectionDraft;
  setConnectionDraft: (draft: ConnectionDraft) => void;
  connectionTypes: ControlFlowType[];
  connectionTypeLabels: Record<ControlFlowType, string>;
  isConnectionTypeAllowed: (type: ControlFlowType) => boolean;
  connectFrom: FlowContainer | null;
  flowControlTypes: ContainerType[];
  stepContainerTypes: ContainerType[];
  flowNodeLabels: Record<ContainerType, string>;
  colorForType: Record<ContainerType, ContainerColor>;
  containerColors: ContainerColor[];
  colorMeanings: Record<ContainerColor, string>;
  otherMaps: string[];
  /** The most serious finding of each step, to mark it on the map. */
  findingByStep: Map<string, Finding>;
  /** Steps and connections that an AI or a file just changed. */
  changedSteps: Map<string, "new" | "changed">;
  changedConnections: Set<string>;
  sidePanel: ReactNode;
  onOpenMap: (containerId: string) => void;
  onShowFinding: (finding: Finding) => void;
  onCreateWorkflow: () => void;
  onImport: () => void;
  onAddStep: (type: ContainerType) => void;
  onSaveStep: () => void;
  onDeleteStep: () => void;
  onDuplicateStep: () => void;
  onCloseStep: () => void;
  onStartConnect: () => void;
  onCancelConnect: () => void;
  onSelectConnection: (connectionId: string) => void;
  onSaveConnection: () => void;
  onDeleteConnection: (connectionId: string) => void;
  onConnectionHoverChange: (connectionId: string | null) => void;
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
  onAutoArrange: () => void;
  onUpdateConnectionDrag: (clientX: number, clientY: number, targetContainerId: string | null) => void;
  onCompleteConnectionDrag: (targetContainerId: string | null) => void;
  isConnectionTargetValid: (fromContainerId: string, toContainerId: string) => boolean;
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
}

export function WorkflowEditorView(props: WorkflowEditorViewProps) {
  const {
    selectedWorkflow,
    selectedStep,
    isStartSelected,
    newStepId,
    stepIsDirty,
    containersInWorkflow,
    containerDraft,
    setContainerDraft,
    positionedNodes,
    nodePositionOverrides,
    canvasStageSize,
    childMap,
    collapsedContainerIds,
    canvasScaleStyle,
    canvasViewportRef,
    stageRef,
    bottomBarRef,
    nodeRefs,
    canvasEdges,
    canvasMergeJunctions,
    miniMapNodes,
    miniMapViewport,
    miniMapVisible,
    connectionDragPreview,
    hoveredConnectionId,
    selectedConnection,
    connectionIsDirty,
    connectionDraft,
    setConnectionDraft,
    connectionTypes,
    connectionTypeLabels,
    isConnectionTypeAllowed,
    connectFrom,
    flowControlTypes,
    stepContainerTypes,
    flowNodeLabels,
    colorForType,
    containerColors,
    colorMeanings,
    otherMaps,
    findingByStep,
    changedSteps,
    changedConnections,
    sidePanel,
    onOpenMap,
    onShowFinding,
    onCreateWorkflow,
    onImport,
    onAddStep,
    onSaveStep,
    onDeleteStep,
    onDuplicateStep,
    onCloseStep,
    onStartConnect,
    onCancelConnect,
    onSelectConnection,
    onSaveConnection,
    onDeleteConnection,
    onConnectionHoverChange,
    onToggleCollapse,
    onOpenContainerContextMenu,
    onOpenConnectionContextMenu,
    onStartConnectionDrag,
    onStartNodeDrag,
    onNodeClick,
    onAutoArrange,
    onUpdateConnectionDrag,
    onCompleteConnectionDrag,
    isConnectionTargetValid,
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
  } = props;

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
    // The whole step catches the line, so nobody has to hit the small connection point.
    const stepUnder = (event: PointerEvent) => {
      const { fromContainerId } = connectionDragPreview;
      const element = document.elementFromPoint(event.clientX, event.clientY);
      const id = element?.closest<HTMLElement>("[data-step-id]")?.dataset.stepId;
      return id && id !== fromContainerId && isConnectionTargetValid(fromContainerId, id) ? id : null;
    };
    const onPointerMove = (event: PointerEvent) => onUpdateConnectionDrag(event.clientX, event.clientY, stepUnder(event));
    const onPointerUp = (event: PointerEvent) => onCompleteConnectionDrag(stepUnder(event));
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };
  }, [connectionDragPreview, isConnectionTargetValid, onCompleteConnectionDrag, onUpdateConnectionDrag]);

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

  const renderPort = (container: FlowContainer, port: "default" | "true" | "false", label: string) => {
    const isSource =
      connectionDragPreview?.fromContainerId === container.id && connectionDragPreview.outputPort === port;
    return (
      <button
        type="button"
        className={`port port-out port-out-${port} ${isSource ? "port-active" : ""}`}
        onPointerDown={(event) => handleOutputAnchorDown(container.id, port, event)}
        aria-label={label}
        title={label}
      />
    );
  };

  const activeEdges = canvasEdges.filter(
    (edge) => edge.id === hoveredConnectionId || edge.id === selectedConnection?.id || changedConnections.has(edge.id),
  );
  const titleOf = (stepId: string) => containersInWorkflow.find((container) => container.id === stepId)?.title ?? "";
  const connectingFromId = connectFrom?.id ?? connectionDragPreview?.fromContainerId ?? null;

  return (
    <main className={`editor ${connectingFromId ? "is-connecting" : ""}`}>
      <div
        className="canvas"
        ref={canvasViewportRef}
        onPointerDown={(event) => {
          if (event.button !== 0 && event.button !== 1) {
            return;
          }
          const target = event.target as HTMLElement;
          if (target.closest(".node-wrapper") || target.closest("button") || target.closest(".edge-layer")) {
            return;
          }
          event.preventDefault();
          (document.activeElement as HTMLElement | null)?.blur();
          onStartCanvasPan(event.clientX, event.clientY);
        }}
      >
        <div className="canvas-zoom-shell" style={canvasScaleStyle}>
          <div
            className="canvas-stage"
            ref={stageRef}
            style={{ width: `${canvasStageSize.width}px`, height: `${canvasStageSize.height}px` }}
          >
            <div className="node-canvas">
              {positionedNodes.map((node) => {
                const container = node.container;
                const override = nodePositionOverrides[container.id];
                const selected = selectedStep?.id === container.id;
                const hasChildren = (childMap.get(container.id)?.length ?? 0) > 0;
                const finding = findingByStep.get(container.id);
                const change = changedSteps.get(container.id);
                const openedMap = openedMapOf(container);
                const text = container.description || (typeof container.metadata?.model === "string" ? container.metadata.model : "");
                const isDropTarget = connectionDragPreview?.targetContainerId === container.id;
                const cannotConnect =
                  connectingFromId != null &&
                  connectingFromId !== container.id &&
                  !isConnectionTargetValid(connectingFromId, container.id);
                return (
                  <div
                    key={container.id}
                    data-step-id={container.id}
                    className={`node-wrapper ${selected || isDropTarget ? "is-selected" : ""} ${cannotConnect ? "is-dimmed" : ""}`}
                    style={{ left: `${override?.x ?? node.x}px`, top: `${override?.y ?? node.y}px` }}
                    ref={(el) => {
                      nodeRefs.current[container.id] = el;
                    }}
                  >
                    <button
                      type="button"
                      className="node-card"
                      onPointerDown={(event) => {
                        if (event.button === 0) {
                          onStartNodeDrag(container.id, event.clientX, event.clientY);
                        }
                      }}
                      onClick={() => onNodeClick(container.id)}
                      onContextMenu={(event) => handleContainerContextMenu(container.id, event)}
                      title={container.description || undefined}
                      aria-pressed={selected}
                    >
                      <Icon name={iconForStep(container)} size={22} className={`tone-${container.color}`} />
                      <span className="node-text">
                        <span className="node-title">{container.title}</span>
                        {text ? <span className="node-description">{text}</span> : null}
                      </span>
                    </button>
                    {finding || change || openedMap ? (
                      <div className="node-tags">
                        {change ? <span className={`tag tag-${change}`}>{change === "new" ? "New" : "Changed"}</span> : null}
                        {openedMap ? (
                          <button
                            type="button"
                            className="tag tag-button"
                            title={`Open the map "${openedMap}"`}
                            onClick={() => onOpenMap(container.id)}
                          >
                            <Icon name="open" size={14} />
                            <span>{openedMap}</span>
                          </button>
                        ) : null}
                        {finding ? (
                          <button
                            type="button"
                            className="tag tag-button tag-icon"
                            title={finding.message}
                            aria-label={finding.message}
                            onClick={() => onShowFinding(finding)}
                          >
                            <FindingIcon level={finding.level} size={14} />
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                    {!isStartStep(container) ? (
                      <span className={`port port-in ${isDropTarget ? "port-active" : ""}`} aria-hidden="true" />
                    ) : null}
                    {container.containerType === "if_else" ? (
                      <>
                        {renderPort(container, "true", `Drag to connect "if" from ${container.title}`)}
                        {renderPort(container, "false", `Drag to connect "else" from ${container.title}`)}
                      </>
                    ) : (
                      renderPort(container, "default", `Drag to connect from ${container.title}`)
                    )}
                    {hasChildren ? (
                      <Button className="node-group-toggle" onClick={() => onToggleCollapse(container.id)}>
                        {collapsedContainerIds.has(container.id) ? "Show group" : "Hide group"}
                      </Button>
                    ) : null}
                  </div>
                );
              })}
            </div>
            <svg className="edge-layer" xmlns="http://www.w3.org/2000/svg">
              <defs>
                {["arrow", "arrow-active"].map((id) => (
                  <marker
                    key={id}
                    id={id}
                    markerUnits="userSpaceOnUse"
                    viewBox="0 0 10 10"
                    markerWidth={ARROW_LENGTH}
                    markerHeight={ARROW_LENGTH}
                    refX="1"
                    refY="5"
                    orient="auto"
                  >
                    <path d="M 1 1 L 9 5 L 1 9 z" />
                  </marker>
                ))}
              </defs>
              {canvasEdges.map((edge) => (
                <g key={edge.id}>
                  <path
                    className="edge-hit-area"
                    d={edge.path}
                    onPointerEnter={() => onConnectionHoverChange(edge.id)}
                    onPointerLeave={() => onConnectionHoverChange(null)}
                    onClick={() => onSelectConnection(edge.id)}
                    onContextMenu={(event) => handleConnectionContextMenu(edge.id, event)}
                  />
                  <path className="edge-path" d={edge.path} markerEnd="url(#arrow)" />
                </g>
              ))}
              {activeEdges.map((edge) => (
                <path key={edge.id} className="edge-path edge-path-active" d={edge.path} markerEnd="url(#arrow-active)" />
              ))}
              {connectionDragPreview ? (
                <path className="edge-path edge-path-preview" d={previewPath(connectionDragPreview)} />
              ) : null}
              {canvasMergeJunctions
                .filter((junction) => junction.label)
                .map((junction) => (
                  <text key={junction.id} x={junction.x} y={junction.y - 14} className="edge-label">
                    {junction.label}
                  </text>
                ))}
            </svg>
            <div className="edge-labels">
              {canvasEdges.map((edge) => {
                const text = edgeLabelText(edge);
                // Without a text there is only the "Edit" tag, which is for the line you point at.
                const isActive = activeEdges.includes(edge) && Boolean(text || edge.id === hoveredConnectionId || edge.id === selectedConnection?.id);
                const icon = iconForConnection(edge.controlFlowType);
                // Where space is short, the text matters more than the icon.
                const showsIcon = edge.controlFlowType !== "THEN" && edgeLabelWidth(edge) <= edge.labelMaxWidth;
                return (
                  <button
                    key={edge.id}
                    type="button"
                    className={`edge-label ${isActive ? "is-active" : ""} ${text ? "" : "is-empty"}`}
                    style={{ left: `${edge.labelX}px`, top: `${edge.labelY}px`, maxWidth: `${edge.labelMaxWidth}px` }}
                    onPointerEnter={() => onConnectionHoverChange(edge.id)}
                    onPointerLeave={() => onConnectionHoverChange(null)}
                    onClick={() => onSelectConnection(edge.id)}
                    onContextMenu={(event) => handleConnectionContextMenu(edge.id, event)}
                    title={[text, connectionTypeLabels[edge.controlFlowType]].filter(Boolean).join("\n")}
                    aria-label={`Edit connection from ${titleOf(edge.from)} to ${titleOf(edge.to)}`}
                  >
                    {!text ? <Icon name="edit" size={14} /> : showsIcon ? <Icon name={icon.name} size={14} className={icon.className} /> : null}
                    <span>{text || "Edit"}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {connectFrom ? (
        <div className="connect-hint" role="status">
          <span>{`Click the step that comes after "${connectFrom.title}"`}</span>
          <Button onClick={onCancelConnect}>Cancel</Button>
        </div>
      ) : null}

      {!selectedWorkflow ? (
        <div className="empty-state">
          <h2>No map yet</h2>
          <p>Create one, or import a map your AI wrote.</p>
          <div className="actions">
            <Button onClick={onImport}>Import</Button>
            <Button variant="primary" icon="plus" onClick={onCreateWorkflow}>
              New map
            </Button>
          </div>
        </div>
      ) : null}

      {sidePanel}

      <div className="editor-bottom" ref={bottomBarRef}>
        {selectedStep ? (
          <StepForm
            step={selectedStep}
            isStart={isStartSelected}
            isNew={newStepId === selectedStep.id}
            dirty={stepIsDirty}
            draft={containerDraft}
            setDraft={setContainerDraft}
            otherSteps={containersInWorkflow.filter((container) => container.id !== selectedStep.id)}
            types={[...stepContainerTypes, ...flowControlTypes]}
            typeLabels={flowNodeLabels}
            colors={containerColors}
            colorForType={colorForType}
            colorMeanings={colorMeanings}
            otherMaps={otherMaps}
            onSave={onSaveStep}
            onConnect={onStartConnect}
            onDuplicate={onDuplicateStep}
            onDelete={onDeleteStep}
            onClose={onCloseStep}
          />
        ) : null}
        {selectedConnection ? (
          <ConnectionForm
            connection={selectedConnection}
            fromTitle={titleOf(selectedConnection.fromContainerId)}
            toTitle={titleOf(selectedConnection.toContainerId)}
            fromIfElse={containersInWorkflow.some(
              (container) => container.id === selectedConnection.fromContainerId && container.containerType === "if_else",
            )}
            isCutOff={canvasEdges.some((edge) => edge.id === selectedConnection.id && edgeLabelWidth(edge, false) > edge.labelMaxWidth)}
            dirty={connectionIsDirty}
            draft={connectionDraft}
            onChange={setConnectionDraft}
            types={connectionTypes}
            typeLabels={connectionTypeLabels}
            isTypeAllowed={isConnectionTypeAllowed}
            onSave={onSaveConnection}
            onDelete={() => onDeleteConnection(selectedConnection.id)}
            onClose={onCloseStep}
          />
        ) : null}
        {selectedWorkflow ? (
          <div className="editor-tools">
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
            <div className="toolbar" role="toolbar" aria-label="Map tools">
              <Button variant="quiet" icon="undo" aria-label="Undo" onClick={onUndo} disabled={!canUndo} />
              <Button variant="quiet" icon="redo" aria-label="Redo" onClick={onRedo} disabled={!canRedo} />
              <span className="toolbar-divider" aria-hidden="true" />
              <Button variant="quiet" icon="minus" aria-label="Zoom out" onClick={onZoomOut} />
              <span className="toolbar-zoom">{`${zoomPercent}%`}</span>
              <Button variant="quiet" icon="plus" aria-label="Zoom in" onClick={onZoomIn} />
              <Button variant="quiet" icon="fit" aria-label="Fit map to screen" onClick={onFitToView} />
              <span className="toolbar-divider" aria-hidden="true" />
              <Button variant="quiet" icon="arrange" aria-label="Arrange steps" onClick={onAutoArrange} />
              <Button
                variant="quiet"
                icon="overview"
                aria-label={miniMapVisible ? "Hide overview" : "Show overview"}
                aria-pressed={miniMapVisible}
                onClick={onToggleMiniMap}
              />
            </div>
            <Menu
              label="Add step"
              side="top"
              align="end"
              triggerClassName="btn btn-primary"
              trigger={
                <>
                  <Icon name="plus" />
                  Add step
                </>
              }
            >
              <p className="menu-heading">Steps</p>
              {stepContainerTypes.map((type) => (
                <MenuItem key={type} icon={iconForType(type)} iconClassName={`tone-${colorForType[type]}`} onClick={() => onAddStep(type)}>
                  {flowNodeLabels[type]}
                </MenuItem>
              ))}
              <p className="menu-heading">Branches and end</p>
              {flowControlTypes.map((type) => (
                <MenuItem key={type} icon={iconForType(type)} iconClassName={`tone-${colorForType[type]}`} onClick={() => onAddStep(type)}>
                  {flowNodeLabels[type]}
                </MenuItem>
              ))}
            </Menu>
          </div>
        ) : null}
      </div>
    </main>
  );
}
