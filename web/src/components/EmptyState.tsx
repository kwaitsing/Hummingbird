import { Icon, type IconName } from "./Icon";
import { Shape } from "./Shape";

// Morphing flower hero with an icon, and a short label under it.
export const EmptyState = ({ icon, label }: { icon: IconName; label: string }) => (
  <div className="flex flex-col items-center gap-5 px-6 py-16 text-center text-on-surface-variant">
    <Shape kind="flower" morph className="size-28 bg-tertiary-container text-on-tertiary-container anim-bob">
      <Icon name={icon} className="size-12" />
    </Shape>
    <p className="text-lg font-bold text-on-surface">{label}</p>
  </div>
);
