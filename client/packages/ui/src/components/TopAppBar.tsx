import { useEffect, useState, type ReactNode } from "react";
import { VersionLine } from "./VersionLine";
import { LanguageSwitcher } from "./LanguageSwitcher";

export interface TopAppBarProps {
  title: string;
  /** Client build, e.g. "sharon@b01". */
  client: string;
  /** Server build. Null or undefined shows "—". */
  server?: string | null;
  serverLabel?: string;
  clientLabel?: string;
  hideServer?: boolean;
  /** Shown before the title, e.g. a back button. */
  leading?: ReactNode;
  /** Shown after the title, e.g. a log-out button. */
  trailing?: ReactNode;
}

// Standard small app bar: 64px, leading navigation, title and trailing actions.
export const TopAppBar = ({
  title,
  client,
  server,
  serverLabel,
  clientLabel,
  hideServer,
  leading,
  trailing,
}: TopAppBarProps) => {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const update = () => setScrolled(window.scrollY > 4);
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);
  return (
  <header className="md-app-bar sticky top-0 z-20 text-on-surface" data-scrolled={scrolled} style={{ viewTransitionName: "app-bar" }}>
    <div className="mx-auto flex h-16 max-w-7xl items-center gap-3 px-4 sm:px-6">
        {leading}
        <h1 className="min-w-0 flex-1 truncate text-[22px] leading-7 font-normal">{title}</h1>
        <div className="min-w-0 shrink-0 text-right text-on-surface-variant">
          <VersionLine
            client={client}
            server={server}
            serverLabel={serverLabel}
            clientLabel={clientLabel}
            hideServer={hideServer}
          />
        </div>
        <LanguageSwitcher />
        {trailing}
    </div>
  </header>
  );
};
