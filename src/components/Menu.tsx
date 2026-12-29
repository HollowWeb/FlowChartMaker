import { useEffect, useRef, useState, type ButtonHTMLAttributes, type KeyboardEvent, type ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

interface MenuProps {
  /** Contents of the button that opens the menu. */
  trigger: ReactNode;
  triggerClassName?: string;
  label: string;
  align?: "start" | "end";
  side?: "bottom" | "top";
  children: ReactNode;
}

/** A button with a small menu. Choosing an item, clicking elsewhere or Escape closes it. */
export function Menu({ trigger, triggerClassName = "btn btn-secondary", label, align = "start", side = "bottom", children }: MenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    rootRef.current?.querySelector<HTMLButtonElement>("[role=menuitem]:not(:disabled)")?.focus();
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  }, [open]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (!open) {
      return;
    }
    // Keeps the canvas shortcuts (arrows, letters) from also reacting.
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const items = Array.from(rootRef.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]:not(:disabled)") ?? []);
      const index = items.indexOf(document.activeElement as HTMLButtonElement);
      items[(index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
    }
  };

  return (
    <div className="menu-root" ref={rootRef} onKeyDown={onKeyDown}>
      <button
        ref={triggerRef}
        type="button"
        className={triggerClassName}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((old) => !old)}
      >
        {trigger}
      </button>
      {open ? (
        <div
          className={`menu menu-${align} menu-${side}`}
          role="menu"
          aria-label={label}
          onClick={(event) => {
            if ((event.target as HTMLElement).closest("[role=menuitem]")) {
              setOpen(false);
            }
          }}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
}

interface MenuItemProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon?: IconName;
  iconClassName?: string;
  danger?: boolean;
}

export function MenuItem({ icon, iconClassName, danger, children, className, ...rest }: MenuItemProps) {
  return (
    <button
      type="button"
      role="menuitem"
      className={["menu-item", danger ? "menu-item-danger" : "", className].filter(Boolean).join(" ")}
      {...rest}
    >
      {icon ? <Icon name={icon} className={iconClassName} /> : null}
      <span>{children}</span>
    </button>
  );
}
