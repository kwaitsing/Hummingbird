import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { session, useToken } from "../lib/session";
import { useServerVersion } from "../lib/version";
import { IconButton } from "./IconButton";
import { VersionLine } from "./VersionLine";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { useT } from "../i18n";

// Standard small app bar, matching the Controller and Bridge.
export const TopAppBar = () => {
  const t = useT();
  const token = useToken();
  const server = useServerVersion();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const onDetail = pathname.startsWith("/channels/");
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
          {onDetail && (
            <IconButton icon="back" label={t("app.back")} onClick={() => navigate("/", { viewTransition: true })} />
          )}
          <h1 className="min-w-0 flex-1 truncate text-[22px] leading-7 font-normal">Hummingbird</h1>
          <div className="min-w-0 shrink-0 text-right text-on-surface-variant">
            <VersionLine server={server} />
          </div>
          <LanguageSwitcher />
          {token && (
            <IconButton
              icon="logout"
              label={t("app.logOut")}
              onClick={() => session.clear()}
            />
          )}
      </div>
    </header>
  );
};
