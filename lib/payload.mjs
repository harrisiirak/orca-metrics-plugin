// Only the fields the collector reads leave Orca; pane titles, terminal ids and session ids stay behind.
const FORWARDED_FIELDS = {
  'agent.status.changed': ['workspaceId', 'paneKey', 'state', 'receivedAt'],
  'workspace.created': ['workspaceId', 'path', 'branch'],
  'workspace.removed': ['workspaceId', 'path'],
};

export const EVENTS = Object.keys(FORWARDED_FIELDS);

/**
 * The part of an Orca event payload the plugin sends to the collector.
 * @param {string} name
 * @param {unknown} payload
 */
export function forwardedPayload(name, payload) {
  const fields = FORWARDED_FIELDS[name] ?? [];
  const source = typeof payload === 'object' && payload !== null ? payload : {};
  return Object.fromEntries(
    fields
      .filter((field) => field in source)
      .map((field) => [field, source[field]]),
  );
}
