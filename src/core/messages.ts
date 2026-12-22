import { describeCommand } from './command';
import { versionCommand, type FrachtStatus } from './discovery';
import { formatVersion, MINIMUM_VERSION, type Version } from './version';
import { WORKSPACES_MINIMUM_VERSION } from './workspaces';

export const INSTALLATION_URL = 'https://sockel12.github.io/fracht/getting-started/installation.html';

export type MessageAction =
  'installation' | 'open-setting' | 'show-output' | 'restart-server' | 'show-debuggers' | 'open-debugger-setting';

export interface UserMessage {
  readonly severity: 'error' | 'warning';
  readonly text: string;
  readonly actions: readonly MessageAction[];
}

const NEEDED = `fracht ${formatVersion(MINIMUM_VERSION)} or newer`;

export function statusMessage(status: FrachtStatus): UserMessage | undefined {
  switch (status.kind) {
    case 'ready':
      return undefined;
    case 'setting-invalid':
      return {
        severity: 'error',
        text: `The setting fracht.path is \`${status.value}\`, which cannot be used: ${status.reason}. Set it to the absolute path of the fracht program, or leave it empty to use fracht from PATH.`,
        actions: ['open-setting'],
      };
    case 'not-found':
      return status.source === 'path'
        ? {
            severity: 'error',
            text: `fracht was not found: no program named fracht is in PATH. Install ${NEEDED}, or set fracht.path to the fracht program.`,
            actions: ['installation', 'open-setting'],
          }
        : {
            severity: 'error',
            text: `fracht was not found at ${status.program}, which the setting fracht.path names. Correct the setting, or install ${NEEDED} there.`,
            actions: ['open-setting', 'installation'],
          };
    case 'cannot-run':
      return {
        severity: 'error',
        text: `${status.program} could not be started: ${status.reason}. Check that it is the fracht program and that it is executable.`,
        actions: ['open-setting', 'show-output'],
      };
    case 'failed':
      return {
        severity: 'error',
        text: `\`${describeCommand(versionCommand(status.program))}\` ${status.ending}. Its output is in the output channel fracht.`,
        actions: ['show-output', 'open-setting'],
      };
    case 'unrecognized':
      return {
        severity: 'error',
        text: `\`${describeCommand(versionCommand(status.program))}\` did not print the version of fracht. Check that ${programOrigin(status.source)} is fracht.`,
        actions: ['open-setting', 'show-output'],
      };
    case 'too-old':
      return {
        severity: 'warning',
        text: `fracht ${formatVersion(status.version)} (${status.program}) is too old for this extension, which needs ${NEEDED}. Update fracht, or set fracht.path to a newer one.`,
        actions: ['installation', 'open-setting'],
      };
  }
}

function programOrigin(source: 'path' | 'setting'): string {
  return source === 'setting' ? 'the program that fracht.path names' : 'the program named fracht in PATH';
}

export function serverGaveUpMessage(crashes: number, windowMinutes: number): UserMessage {
  return {
    severity: 'error',
    text: `The fracht language server stopped ${String(crashes)} times within ${String(windowMinutes)} minutes and is not started again. Its output is in the output channel fracht. Restart it when the cause is fixed.`,
    actions: ['show-output', 'restart-server'],
  };
}

export function serverStartFailedMessage(program: string, reason: string): UserMessage {
  return {
    severity: 'error',
    text: `The fracht language server (\`${program} lsp\`) could not be started: ${reason}. Its output is in the output channel fracht.`,
    actions: ['show-output', 'restart-server'],
  };
}

export function workspaceNeedsNewerFrachtMessage(found: Version, program: string): UserMessage {
  return {
    severity: 'warning',
    text: `This folder uses a fracht workspace, which needs fracht ${formatVersion(WORKSPACES_MINIMUM_VERSION)} or newer. fracht ${formatVersion(found)} (${program}) was found, which cannot read the Fracht.toml of a workspace. Update fracht, or set fracht.path to a newer one.`,
    actions: ['installation', 'open-setting'],
  };
}
