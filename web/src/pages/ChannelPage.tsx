import { Navigate, useParams } from "react-router";
import { ChannelCard } from "../components/ChannelCard";
import { IndexCard } from "../components/IndexCard";
import { useStateCtx } from "../lib/state";

// Single-channel view. Unknown or deleted ids fall back to the list.
export const ChannelPage = () => {
  const { id } = useParams();
  const { state } = useStateCtx();

  if (state === null) return null;

  const channel = state.channels.find((candidate) => candidate.id === id);
  if (!channel) return <Navigate to="/" replace />;

  return (
    <main className="mx-auto w-full max-w-2xl px-4 pt-4 pb-10 lg:max-w-6xl">
      {channel.kind === "index" ? (
        <IndexCard channel={channel} rooms={state.channels.filter((room) => room.index === channel.id)} detail />
      ) : (
        <ChannelCard channel={channel} detail />
      )}
    </main>
  );
};
