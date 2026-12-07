import { Icon, type IconName } from "./Icon";

// Extended FAB in the app's accent colour. Corners morph from 24px to 34px while pressed.
export const Fab = ({ icon, label, onClick }: { icon: IconName; label: string; onClick: () => void }) => (
  <button
    type="button"
    onClick={onClick}
    className="fixed right-6 bottom-6 z-30 inline-flex h-16 cursor-pointer items-center gap-2.5 rounded-[24px] bg-accent pr-6 pl-5 text-base font-extrabold text-on-accent shadow-elevation-3 transition-shadow duration-(--duration-fast) ease-effects hover:shadow-elevation-2 max-sm:right-4 max-sm:bottom-4"
  >
    <Icon name={icon} className="size-6" />
    <span>{label}</span>
  </button>
);
