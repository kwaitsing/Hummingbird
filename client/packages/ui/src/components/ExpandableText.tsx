import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { cx } from "../cx";
import { useT } from "../messages";

export interface ExpandableTextProps {
  text: string;
  /** Lines shown while folded. */
  lines?: number;
  /** Classes of the wrapper (text colour and size are inherited by the text). */
  className?: string;
  /** Accessible name of the text, e.g. "Slave description". */
  label?: string;
}

// Multi-line free text (descriptions) folded to `lines` lines. When it is longer, a More/Less toggle unfolds it in place
// instead of cutting it off. The toggle appears only when the folded text actually overflows, and is re-measured when
// the text or the available width changes.
export const ExpandableText = ({ text, lines = 3, className, label }: ExpandableTextProps) => {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const ref = useRef<HTMLParagraphElement>(null);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || open) return;
    const measure = () => setOverflows(element.scrollHeight > element.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [text, lines, open]);

  const folded: CSSProperties = { display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: lines, overflow: "hidden" };
  return (
    <div className={cx("min-w-0", className)}>
      <p ref={ref} aria-label={label} className="break-words whitespace-pre-line" style={open ? undefined : folded}>{text}</p>
      {(overflows || open) && (
        <button
          type="button"
          aria-expanded={open}
          onClick={(event) => {
            event.stopPropagation();
            setOpen((value) => !value);
          }}
          className="mt-0.5 cursor-pointer rounded-full text-sm font-bold text-primary hover:underline"
        >
          {open ? t("showLess") : t("showMore")}
        </button>
      )}
    </div>
  );
};
