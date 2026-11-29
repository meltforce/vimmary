import type { KeyboardEvent, RefObject } from "react";

/**
 * Arrow keys, Home and End move through the `role="menuitem"` elements of a
 * menu. Returns the onKeyDown handler for the menu element.
 */
export function useMenuKeys(menuRef: RefObject<HTMLElement | null>) {
  return (e: KeyboardEvent) => {
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    if (items.length === 0) return;
    const at = items.indexOf(document.activeElement as HTMLElement);
    let next = -1;
    if (e.key === "ArrowDown") next = (at + 1) % items.length;
    else if (e.key === "ArrowUp") next = (at - 1 + items.length) % items.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = items.length - 1;
    if (next < 0) return;
    e.preventDefault();
    items[next].focus();
  };
}
