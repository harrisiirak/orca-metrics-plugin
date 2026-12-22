// Orca Metrics plugin worker: forwards agent and workspace events to the local collector.
import { createForwarder } from './lib/forwarder.mjs';
import { EVENTS, forwardedPayload } from './lib/payload.mjs';

let forwarder;

export default function activate(orca) {
  forwarder = createForwarder(orca);
  for (const name of EVENTS) {
    orca.events.on(name, (payload) =>
      forwarder.enqueue(name, forwardedPayload(name, payload)),
    );
  }
}

export async function deactivate() {
  await forwarder?.flush();
}
