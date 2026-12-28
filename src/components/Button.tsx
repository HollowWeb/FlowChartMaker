import type { ButtonHTMLAttributes, ReactNode } from "react";

type ButtonVariant = "primary" | "secondary" | "danger" | "ghost" | "unstyled";
type ButtonSize = "sm" | "md";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  iconOnly?: boolean;
  active?: boolean;
  fullWidth?: boolean;
  align?: "start" | "center";
  children: ReactNode;
}

const variantClassMap: Record<ButtonVariant, string> = {
  primary: "primary-btn",
  secondary: "secondary-btn",
  danger: "danger-btn",
  ghost: "ghost-btn",
  unstyled: "",
};

export function Button({
  variant = "secondary",
  size = "md",
  iconOnly = false,
  active = false,
  fullWidth = false,
  align = "center",
  className,
  type = "button",
  children,
  ...rest
}: ButtonProps) {
  const isStyled = variant !== "unstyled";
  const classes = [
    isStyled ? "btn" : "",
    variantClassMap[variant],
    size === "sm" ? "btn-sm" : "",
    iconOnly ? "btn-icon" : "",
    fullWidth ? "btn-full" : "",
    align === "start" ? "btn-align-start" : "",
    active ? "is-active" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <button
      type={type}
      className={classes}
      aria-pressed={active ? true : undefined}
      {...rest}
    >
      {iconOnly ? (
        <span className="icon-btn-glyph" aria-hidden="true">
          {children}
        </span>
      ) : (
        children
      )}
    </button>
  );
}

interface FabButtonProps extends Omit<ButtonProps, "variant" | "size" | "iconOnly" | "active" | "fullWidth" | "align"> {}

export function FabButton({ className, children, ...rest }: FabButtonProps) {
  const classes = ["project-create-fab", className].filter(Boolean).join(" ");
  return (
    <button type="button" className={classes} {...rest}>
      <span className="fab-btn-glyph" aria-hidden="true">
        {children}
      </span>
    </button>
  );
}
