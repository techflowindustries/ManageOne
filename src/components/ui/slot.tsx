import { Children, cloneElement, isValidElement, type CSSProperties, type ReactElement } from "react";
import { cn } from "@/lib/cn";

/**
 * Permite aplicar as classes de um wrapper a um único elemento filho
 * (por exemplo, um <Link>), sem criar um <a> dentro de <a>.
 */
export function Slot({ children, className, style }: { children: ReactElement; className?: string; style?: CSSProperties }) {
  if (!isValidElement(children)) return null;
  const child = Children.only(children) as ReactElement<{ className?: string; style?: CSSProperties }>;
  return cloneElement(child, {
    className: cn(className, child.props.className),
    style: style ? { ...style, ...child.props.style } : child.props.style,
  });
}
