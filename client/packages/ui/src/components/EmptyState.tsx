import { Icon, type IconName } from "./Icon";
import { Shape } from "./Shape";

export interface EmptyStateProps {
  icon: IconName;
  /** Short line under the icon, e.g. "No servers". */
  label: string;
}

// Centered placeholder for an empty list or a blocked screen: a morphing flower hero with the icon.
export const EmptyState = ({ icon, label }: EmptyStateProps) => (
  <div className="flex flex-col items-center gap-5 px-6 py-16 text-center text-on-surface-variant">
    <Shape kind="flower" morph className="anim-bob size-28 bg-tertiary-container text-on-tertiary-container">
      <Icon name={icon} className="size-12" />
    </Shape>
    <p className="text-lg font-bold text-on-surface">{label}</p>
  </div>
);
