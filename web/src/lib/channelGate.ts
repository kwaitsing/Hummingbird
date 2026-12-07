import { api } from "./api";
import type { OutputBody } from "./types";

// Per-channel output gate. Stop bumps the generation and aborts every in-flight
// output request, so nothing sent before Stop can land after it. Queued sends
// captured an older generation and are dropped when they fire.

interface Gate {
  generation: number;
  inFlight: Set<AbortController>;
}

const gates = new Map<string, Gate>();

function gateOf(channelId: string): Gate {
  let gate = gates.get(channelId);
  if (!gate) {
    gate = { generation: 0, inFlight: new Set() };
    gates.set(channelId, gate);
  }
  return gate;
}

export function currentGeneration(channelId: string): number {
  return gateOf(channelId).generation;
}

export async function sendOutput(
  channelId: string,
  generation: number,
  path: string,
  body: OutputBody,
): Promise<void> {
  const gate = gateOf(channelId);
  if (generation !== gate.generation) return;

  const controller = new AbortController();
  gate.inFlight.add(controller);
  try {
    await api.post(path, body, controller.signal);
  } catch (err) {
    // An abort caused by Stop is expected, not an error.
    if (!controller.signal.aborted) throw err;
  } finally {
    gate.inFlight.delete(controller);
  }
}

// Called by Stop before it sends the stop request.
export function invalidateOutputs(channelId: string): void {
  const gate = gateOf(channelId);
  gate.generation += 1;
  for (const controller of gate.inFlight) controller.abort();
  gate.inFlight.clear();
}
