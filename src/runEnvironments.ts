import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';
import { DEBUGGER_INFO, DEBUGGERS, runEnvironmentFields } from './core/debugging';
import { DEBUG_TYPE } from './runAndDebug';

const TOKEN_KEY = 'frachtRunEnvironment';
const MOST_PENDING = 32;

// fracht's run environment comes from manifests of dependencies, so VS Code must not substitute
// `${...}` in it. The configuration carries only a token; the variables are added by the hook that
// runs after the substitution.
export class RunEnvironments implements vscode.DebugConfigurationProvider, vscode.Disposable {
  private readonly pending = new Map<string, Readonly<Record<string, string>>>();
  private readonly registrations: vscode.Disposable[];

  constructor() {
    this.registrations = [DEBUG_TYPE, ...DEBUGGERS.map((name) => DEBUGGER_INFO[name].type)].map((type) =>
      vscode.debug.registerDebugConfigurationProvider(type, this),
    );
  }

  reserve(environment: Readonly<Record<string, string>> | undefined): Record<string, string> {
    if (environment === undefined || Object.keys(environment).length === 0) {
      return {};
    }
    const token = randomUUID();
    this.pending.set(token, environment);
    for (const stale of [...this.pending.keys()].slice(0, Math.max(0, this.pending.size - MOST_PENDING))) {
      this.pending.delete(stale);
    }
    return { [TOKEN_KEY]: token };
  }

  resolveDebugConfigurationWithSubstitutedVariables(
    _folder: vscode.WorkspaceFolder | undefined,
    configuration: vscode.DebugConfiguration,
  ): vscode.DebugConfiguration {
    const token: unknown = configuration[TOKEN_KEY];
    if (typeof token !== 'string') {
      return configuration;
    }
    const environment = this.pending.get(token);
    this.pending.delete(token);
    const resolved: vscode.DebugConfiguration = {
      ...Object.fromEntries(Object.entries(configuration).filter(([key]) => key !== TOKEN_KEY)),
      type: configuration.type,
      request: configuration.request,
      name: configuration.name,
    };
    return environment === undefined ? resolved : { ...resolved, ...runEnvironmentFields(resolved, environment) };
  }

  dispose(): void {
    for (const registration of this.registrations) {
      registration.dispose();
    }
  }
}
