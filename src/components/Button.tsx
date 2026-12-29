import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

/** Every button has the same height, corners and text; the variant only sets its colors. */
type ButtonVariant = "primary" | "secondary" | "danger" | "quiet";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  icon?: IconName;
  /** Leave out for an icon-only button, and give it an aria-label. */
  children?: ReactNode;
}

export function Button({ variant = "secondary", icon, className, type = "button", children, ...rest }: ButtonProps) {
  const classes = ["btn", `btn-${variant}`, children == null ? "btn-icon" : "", className].filter(Boolean).join(" ");
  return (
    <button type={type} className={classes} title={children == null ? rest["aria-label"] : undefined} {...rest}>
      {icon ? <Icon name={icon} /> : null}
      {children}
    </button>
  );
}
