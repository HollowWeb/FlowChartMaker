import { useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { sameName } from "../lib/mapChecks";
import type { ContainerColor, ContainerInput, ContainerType, FlowContainer } from "../types";
import { Button } from "./Button";
import { Icon, iconForStep } from "./Icon";

interface StepFormProps {
  step: FlowContainer;
  isStart: boolean;
  /** Just added: put the cursor in the title so it can be typed right away. */
  isNew: boolean;
  dirty: boolean;
  draft: ContainerInput;
  setDraft: Dispatch<SetStateAction<ContainerInput>>;
  otherSteps: FlowContainer[];
  types: ContainerType[];
  typeLabels: Record<ContainerType, string>;
  colors: ContainerColor[];
  colorForType: Record<ContainerType, ContainerColor>;
  colorMeanings: Record<ContainerColor, string>;
  /** Names of the other maps in this project. */
  otherMaps: string[];
  onSave: () => void;
  onConnect: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onClose: () => void;
}

export function StepForm({
  step,
  isStart,
  isNew,
  dirty,
  draft,
  setDraft,
  otherSteps,
  types,
  typeLabels,
  colors,
  colorForType,
  colorMeanings,
  otherMaps,
  onSave,
  onConnect,
  onDuplicate,
  onDelete,
  onClose,
}: StepFormProps) {
  const titleRef = useRef<HTMLInputElement | null>(null);

  const selectedTitleOf = useRef("");
  useEffect(() => {
    // The draft follows the step a moment later, so wait for it: changing the text would undo the selection.
    if (isNew && draft.title === step.title && selectedTitleOf.current !== step.id) {
      selectedTitleOf.current = step.id;
      titleRef.current?.focus();
      titleRef.current?.select();
    }
  }, [isNew, step.id, step.title, draft.title]);

  const detail = (name: string) => (typeof draft.metadata?.[name] === "string" ? (draft.metadata[name] as string) : "");
  const setDetail = (name: string, value: string) =>
    setDraft((old) => {
      const { [name]: _old, ...rest } = old.metadata ?? {};
      return { ...old, metadata: value ? { ...rest, [name]: value } : rest };
    });
  const openedMap = detail("opensMap");
  const knownMap = otherMaps.find((name) => sameName(name, openedMap));

  return (
    <form
      className="step-form"
      aria-label="Step details"
      onSubmit={(event) => {
        event.preventDefault();
        onSave();
      }}
    >
      <div className="step-form-head">
        <Icon name={iconForStep(step)} size={22} className={`tone-${step.color}`} />
        <h2>{step.title}</h2>
        <Button onClick={onConnect}>Connect</Button>
        {!isStart ? (
          <>
            <Button onClick={onDuplicate}>Duplicate</Button>
            <Button variant="danger" onClick={onDelete}>
              Delete
            </Button>
            <Button variant="primary" type="submit" disabled={!dirty}>
              Save
            </Button>
          </>
        ) : null}
        <Button variant="quiet" icon="close" aria-label="Close details" onClick={onClose} />
      </div>
      {isStart ? (
        <p className="hint">Every map begins here, so this step can't be changed or deleted.</p>
      ) : (
        <div className="form-grid">
          <label className="span-2">
            Title
            <input
              ref={titleRef}
              value={draft.title}
              onChange={(event) => setDraft((old) => ({ ...old, title: event.target.value }))}
            />
          </label>
          <label>
            Type
            <select
              value={draft.containerType}
              onChange={(event) => {
                const containerType = event.target.value as ContainerType;
                setDraft((old) => ({
                  ...old,
                  containerType,
                  // A color the user picked stays; the usual color of a type follows the type.
                  color: old.color === colorForType[old.containerType] ? colorForType[containerType] : old.color,
                }));
              }}
            >
              {types.map((type) => (
                <option key={type} value={type}>
                  {typeLabels[type]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Color
            <select
              value={draft.color}
              onChange={(event) => setDraft((old) => ({ ...old, color: event.target.value as ContainerColor }))}
            >
              {colors.map((color) => (
                <option key={color} value={color}>
                  {colorMeanings[color]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Inside group
            <select
              value={draft.parentContainerId ?? ""}
              onChange={(event) => setDraft((old) => ({ ...old, parentContainerId: event.target.value || null }))}
            >
              <option value="">None</option>
              {otherSteps.map((other) => (
                <option key={other.id} value={other.id}>
                  {other.title}
                </option>
              ))}
            </select>
          </label>
          <label>
            Opens map
            <select value={knownMap ?? openedMap} onChange={(event) => setDetail("opensMap", event.target.value)}>
              <option value="">None</option>
              {openedMap && !knownMap ? <option value={openedMap}>{`${openedMap} (not in this project)`}</option> : null}
              {[...new Set(otherMaps)].map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className="span-2">
            Description
            <textarea
              rows={2}
              value={draft.description ?? ""}
              onChange={(event) => setDraft((old) => ({ ...old, description: event.target.value }))}
            />
          </label>
          <label>
            Source in code
            <textarea
              rows={2}
              value={detail("source")}
              placeholder="File or function"
              onChange={(event) => setDetail("source", event.target.value.replace(/\s*\n\s*/g, " "))}
            />
          </label>
          {draft.containerType === "ai" ? (
            <>
              <label>
                AI model
                <input value={detail("model")} placeholder="Name of the model" onChange={(event) => setDetail("model", event.target.value)} />
              </label>
              <label>
                Gets
                <input value={detail("input")} placeholder="What the AI is given" onChange={(event) => setDetail("input", event.target.value)} />
              </label>
              <label>
                Returns
                <input value={detail("output")} placeholder="What comes back" onChange={(event) => setDetail("output", event.target.value)} />
              </label>
              <label className="span-all">
                Prompt
                <textarea
                  rows={3}
                  value={detail("prompt")}
                  placeholder="What the AI is told to do"
                  onChange={(event) => setDetail("prompt", event.target.value)}
                />
              </label>
            </>
          ) : null}
        </div>
      )}
    </form>
  );
}
