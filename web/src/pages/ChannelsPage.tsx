import { ChannelCard } from "../components/ChannelCard";
import { EmptyState } from "../components/EmptyState";
import { Fab } from "../components/Fab";
import { useChannelActions } from "../hooks/useChannelActions";
import { useStateCtx } from "../lib/state";
import { useT } from "../i18n";

export const ChannelsPage = () => {
  const t = useT();
  const { state } = useStateCtx();
  const actions = useChannelActions();
  const channels = state?.channels ?? [];

  return (
    <main className="mx-auto w-full max-w-7xl px-4 pt-4 pb-32 sm:px-6">
      {state !== null && channels.length === 0 && <EmptyState icon="layers" label={t("channels.empty")} />}

      {channels.length > 0 && (
        <div className="grid grid-cols-1 items-start gap-5 min-[880px]:grid-cols-[repeat(auto-fill,minmax(440px,1fr))]">
          {channels.map((channel) => (
            <ChannelCard key={channel.id} channel={channel} />
          ))}
        </div>
      )}

      <Fab icon="plus" label={t("channels.new")} onClick={() => void actions.create()} />
    </main>
  );
};
