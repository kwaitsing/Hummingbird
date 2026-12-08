import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { IndexBrowser, pairingOn, roomTitle, shareLink, type IndexRoom } from "@hummingbird/core";
import { EmptyState } from "@hummingbird/ui";
import { indexes, indexPairing, touchIndex, type SavedIndex } from "../lib/indexes";
import { addServer } from "../lib/servers";
import { useT } from "../i18n";

// A saved index channel: its rooms, and Join, which saves the room as a server and opens its session.
export const IndexPage = () => {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const t = useT();
  const [saved, setSaved] = useState<SavedIndex | null | undefined>(undefined);

  useEffect(() => {
    let active = true;
    void indexes.get(id).then((entry) => { if (active) setSaved(entry ?? null); }, () => { if (active) setSaved(null); });
    return () => { active = false; };
  }, [id]);

  const pairing = useMemo(() => (saved ? indexPairing(saved) : null), [saved]);
  const onName = useCallback((name: string) => void touchIndex(id, name).catch(() => {}), [id]);

  const join = async (room: IndexRoom) => {
    if (!pairing) return;
    // A single room has no name: it is saved under its slave's name (automatic), or the host label until one is known.
    const server = await addServer(shareLink(pairingOn(pairing, "control", room.controllerKey)), roomTitle(room) ?? undefined, room.kind === "direct");
    navigate(`/s/${server.id}`, { viewTransition: true });
  };

  if (saved === undefined) return null;
  if (!pairing) return <EmptyState icon="link" label={t("index.notFound")} />;
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-5 pb-32 lg:max-w-5xl">
      <IndexBrowser index={pairing} onJoin={join} onName={onName} />
    </main>
  );
};
