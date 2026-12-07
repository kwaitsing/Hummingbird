import { WEB_VERSION } from "../lib/version";
import { useT } from "../i18n";

const LINE = "truncate text-[11px] leading-4 font-bold tracking-wide opacity-80";

// Build info under the app title, one line per side. Shows "—" until the server version is known.
export const VersionLine = ({ server }: { server?: string | null }) => {
  const t = useT();
  return (
    <div className="flex min-w-0 flex-col">
      <p className={LINE}>{t("app.versionServer", { version: server ?? "—" })}</p>
      <p className={LINE}>{t("app.versionClient", { version: WEB_VERSION })}</p>
    </div>
  );
};
