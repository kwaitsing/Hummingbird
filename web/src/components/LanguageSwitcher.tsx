import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { LOCALES, setLocale, useLocale } from "../lib/i18n";
import { cx } from "../lib/cx";
import { Icon } from "./Icon";
import { IconButton } from "./IconButton";

// Globe button with an MD3 menu. Language names are always shown in their own language.
// Copy of client/packages/ui/src/components/LanguageSwitcher.tsx; keep both in sync.
export const LanguageSwitcher = ({ className }: { className?: string }) => {
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) root.current?.querySelector<HTMLElement>("button")?.focus();
  };

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  const onKeyDown = (event: KeyboardEvent) => {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const go = (index: number) => items[(index + items.length) % items.length]?.focus();
    if (event.key === "Escape") { event.preventDefault(); close(true); }
    else if (event.key === "ArrowDown") { event.preventDefault(); go(at + 1); }
    else if (event.key === "ArrowUp") { event.preventDefault(); go(at - 1); }
    else if (event.key === "Home") { event.preventDefault(); go(0); }
    else if (event.key === "End") { event.preventDefault(); go(items.length - 1); }
    else if (event.key === "Tab") setOpen(false);
  };

  return (
    <div ref={root} className={cx("relative shrink-0", className)}>
      <IconButton
        icon="language"
        label="Language / 語言 / 言語"
        aria-haspopup="menu"
        aria-expanded={open}
        className={open ? "bg-on-surface/12" : undefined}
        onClick={() => setOpen((value) => !value)}
      />
      {open && (
        <div
          ref={menu}
          role="menu"
          aria-label="Language"
          onKeyDown={onKeyDown}
          className="anim-pop absolute top-full right-0 z-30 mt-1 flex min-w-48 flex-col gap-0.5 rounded-shape-xl bg-surface-container p-1.5 shadow-elevation-2"
        >
          {LOCALES.map(({ code, name }) => {
            const selected = code === locale;
            return (
              <button
                key={code}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                lang={code}
                onClick={() => { setLocale(code); close(true); }}
                className={cx(
                  "flex h-11 w-full cursor-pointer items-center gap-3 rounded-shape-md px-3 text-left text-sm whitespace-nowrap outline-none",
                  "transition-colors duration-(--duration-fast) hover:bg-on-surface/8 focus-visible:bg-on-surface/12",
                  selected ? "bg-secondary-container font-semibold text-on-secondary-container" : "text-on-surface",
                )}
              >
                <span className="flex-1">{name}</span>
                {selected && <Icon name="check" className="size-5" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
