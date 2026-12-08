import { useId, type InputHTMLAttributes } from "react";
import { cx } from "../cx";

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "size"> {
  label: string;
}

export const TextField = ({ label, id, className, ...input }: TextFieldProps) => {
  const generatedId = useId();
  const fieldId = id ?? generatedId;
  return (
    <label htmlFor={fieldId} className="block text-sm font-bold text-on-surface-variant">
      <span className="mb-2 block pl-2">{label}</span>
      <input
        id={fieldId}
        {...input}
        className={cx(
          "block h-14 w-full min-w-0 appearance-none rounded-shape-xl border-2 border-outline-variant bg-surface-container-highest px-5 text-base font-semibold text-on-surface outline-none",
          "transition-[border-color,box-shadow] focus:border-primary focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-primary)_30%,transparent)] disabled:opacity-50",
          className,
        )}
      />
    </label>
  );
};
