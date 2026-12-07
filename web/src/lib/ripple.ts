// MD3 ripple: a radial state-layer wave from the pointer, painted as a background-image gradient driven by
// registered custom properties (see .md-rippling in the stylesheet). It never changes layout, size or transform,
// so hit areas stay where they are, and it runs through the Web Animations API so it never replaces an element's
// own CSS animation (card entrances, pulsing FABs). Copy of client/packages/ui/src/ripple.ts; keep both in sync.

const TARGETS =
  'button:not(:disabled):not([aria-disabled="true"]):not([data-no-ripple]), summary, [role="menuitem"], [role="menuitemradio"], [role="tab"], label[data-ripple]';

const running = new WeakMap<HTMLElement, Animation>();
let installed = false;

export const installRipple = (): void => {
  if (installed || typeof document === "undefined") return;
  installed = true;
  // Needs registered custom properties so the gradient radius can animate.
  if (typeof CSS === "undefined" || !("registerProperty" in CSS) || typeof Element.prototype.animate !== "function") return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

  document.addEventListener(
    "pointerdown",
    (event) => {
      if (event.button !== 0) return;
      const target = (event.target as Element | null)?.closest?.(TARGETS) as HTMLElement | null;
      if (!target) return;
      const rect = target.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      // Radius that reaches the farthest corner, plus a soft edge.
      const radius = Math.hypot(Math.max(x, rect.width - x), Math.max(y, rect.height - y)) + 16;
      running.get(target)?.cancel();
      target.style.setProperty("--md-rx", `${x}px`);
      target.style.setProperty("--md-ry", `${y}px`);
      target.classList.add("md-rippling");
      const animation = target.animate(
        [
          { "--md-ripple-r": "0px", "--md-ripple-o": "14%" },
          { "--md-ripple-o": "12%", offset: 0.45 },
          { "--md-ripple-r": `${radius}px`, "--md-ripple-o": "0%" },
        ] as Keyframe[],
        { duration: 560, easing: "cubic-bezier(0.2, 0, 0, 1)" },
      );
      running.set(target, animation);
      animation.onfinish = animation.oncancel = () => {
        if (running.get(target) !== animation) return;
        running.delete(target);
        target.classList.remove("md-rippling");
      };
    },
    { passive: true, capture: true },
  );
};
