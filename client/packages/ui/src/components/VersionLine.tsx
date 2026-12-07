import { useT } from "../messages";

const LINE = "truncate text-[11px] leading-4 font-bold tracking-wide opacity-80";

export interface VersionLineProps {
  /** Version of the app itself, e.g. "sharon@b01". */
  client: string;
  /** Version reported by the paired server. Shows "—" until known. */
  server?: string | null;
  /** Label for the client line. Defaults to the translated "client". */
  clientLabel?: string;
  /** Label for the server line. Defaults to the translated "server". */
  serverLabel?: string;
  /** Hides the server line entirely (e.g. before any server is paired). */
  hideServer?: boolean;
}

// Build info under the app title, one line per side. Inherits the bar's text colour.
export const VersionLine = ({ client, server, clientLabel, serverLabel, hideServer = false }: VersionLineProps) => {
  const t = useT();
  return (
    <div className="flex min-w-0 flex-col">
      {!hideServer && <p className={LINE}>{serverLabel ?? t("server")}: {server ?? "—"}</p>}
      <p className={LINE}>{clientLabel ?? t("client")}: {client}</p>
    </div>
  );
};
