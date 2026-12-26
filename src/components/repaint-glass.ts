/**
 * Ask the glass inside an element to measure and draw again. `glass-measure` is the kit's own
 * event for a host that was changed by hand (see the top of liquid-glass/glass-layer.tsx).
 */
export function repaintGlass(root: HTMLElement | null) {
  root?.querySelectorAll("[data-glass-host]").forEach((host) => host.dispatchEvent(new Event("glass-measure")));
  if (root?.matches("[data-glass-host]")) root.dispatchEvent(new Event("glass-measure"));
}
