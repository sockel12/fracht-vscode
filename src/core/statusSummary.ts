import type { FrachtStatus } from './discovery';
import { formatVersion } from './version';

export type ServerState = 'stopped' | 'starting' | 'running' | 'start-failed' | 'gave-up';

export interface StatusSummary {
  readonly text: string;
  readonly detail: string;
  readonly problem: boolean;
}

const SERVER_STATES: Record<ServerState, string> = {
  stopped: 'language server stopped',
  starting: 'language server starting',
  running: 'language server running',
  'start-failed': 'language server failed to start',
  'gave-up': 'language server stopped after repeated crashes',
};

export function summarize(status: FrachtStatus | undefined, server: ServerState): StatusSummary {
  if (status === undefined) {
    return { text: 'fracht', detail: 'looking for fracht', problem: false };
  }
  switch (status.kind) {
    case 'ready':
      return {
        text: `fracht ${formatVersion(status.version)}`,
        detail: `${status.program}, ${SERVER_STATES[server]}`,
        problem: server === 'start-failed' || server === 'gave-up',
      };
    case 'too-old':
      return {
        text: `fracht ${formatVersion(status.version)}`,
        detail: `${status.program}, too old for this extension`,
        problem: true,
      };
    case 'not-found':
      return {
        text: 'fracht not found',
        detail: status.source === 'setting' ? `nothing at ${status.program}` : 'not in PATH',
        problem: true,
      };
    case 'setting-invalid':
      return { text: 'fracht.path invalid', detail: status.reason, problem: true };
    case 'cannot-run':
    case 'failed':
    case 'unrecognized':
      return { text: 'fracht unusable', detail: status.program, problem: true };
  }
}
