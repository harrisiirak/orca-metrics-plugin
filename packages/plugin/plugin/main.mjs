// Orca Metrics plugin worker: forwards agent and worktree events to the local collector.
import { createForwarder } from './lib/forwarder.mjs';

const EVENTS = ['agent.status.changed', 'worktree.created', 'worktree.removed'];

let forwarder;

export default function activate(orca) {
  forwarder = createForwarder(orca);
  for (const name of EVENTS) {
    orca.events.on(name, (payload) => forwarder.enqueue(name, payload));
  }
}

export async function deactivate() {
  await forwarder?.flush();
}
