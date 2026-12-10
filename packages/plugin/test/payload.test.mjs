import { describe, expect, it } from 'vitest';
import { forwardedPayload } from '../plugin/lib/payload.mjs';

describe('forwardedPayload', () => {
  it('keeps only the agent fields the collector reads', () => {
    const payload = {
      workspaceId: 'r1::/w/a',
      workspaceListId: 'ws-1',
      worktreeId: 'r1::/w/a',
      paneKey: 'p1',
      terminalId: 't1',
      title: 'Fix the login bug',
      state: 'working',
      receivedAt: 1_790_000_000_000,
      mainAgent: { state: 'done', stateStartedAt: 1_789_999_999_000 },
      sessionId: 's1',
    };
    expect(forwardedPayload('agent.status.changed', payload)).toEqual({
      workspaceId: 'r1::/w/a',
      paneKey: 'p1',
      state: 'working',
      receivedAt: 1_790_000_000_000,
    });
  });

  it('keeps a null workspaceId for a pane Orca cannot tie to a workspace', () => {
    expect(
      forwardedPayload('agent.status.changed', {
        workspaceId: null,
        paneKey: 'p1',
        state: 'done',
        receivedAt: 1,
      }),
    ).toEqual({
      workspaceId: null,
      paneKey: 'p1',
      state: 'done',
      receivedAt: 1,
    });
  });

  it('keeps the id, path and branch of a created workspace', () => {
    expect(
      forwardedPayload('workspace.created', {
        workspaceId: 'r1::/w/a',
        workspaceListId: 'ws-1',
        kind: 'worktree',
        path: '/w/a',
        branch: 'feature',
      }),
    ).toEqual({ workspaceId: 'r1::/w/a', path: '/w/a', branch: 'feature' });
  });

  it('keeps the id and path of a removed workspace', () => {
    expect(
      forwardedPayload('workspace.removed', {
        workspaceId: 'r1::/w/a',
        kind: 'worktree',
        path: '/w/a',
      }),
    ).toEqual({ workspaceId: 'r1::/w/a', path: '/w/a' });
  });

  it('forwards an empty payload when Orca sends something that is not an object', () => {
    expect(forwardedPayload('workspace.removed', null)).toEqual({});
  });
});
