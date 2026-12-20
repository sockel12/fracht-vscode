// Installs debugger extensions from the Marketplace into .vscode-test/debugger-extensions/<name>/,
// with the VS Code that the tests use: node test/real-debugger/install-debuggers.mjs codelldb,cpptools
import { downloadAndUnzipVSCode, resolveCliArgsFromVSCodeExecutablePath } from '@vscode/test-electron';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const EXTENSIONS = {
  codelldb: 'vadimcn.vscode-lldb',
  cpptools: 'ms-vscode.cpptools',
  'lldb-dap': 'llvm-vs-code-extensions.lldb-dap',
};

const names = (process.argv[2] ?? Object.keys(EXTENSIONS).join(',')).split(',');
const unknown = names.filter((name) => !(name in EXTENSIONS));
if (unknown.length > 0) {
  console.error(`Unknown debugger ${unknown.join(', ')}; known are ${Object.keys(EXTENSIONS).join(', ')}.`);
  process.exit(2);
}

const root = join(import.meta.dirname, '..', '..');
const vscode = await downloadAndUnzipVSCode({
  version: process.env.FRACHT_VSCODE_VERSION ?? 'stable',
  cachePath: join(root, '.vscode-test'),
});
const [cli] = resolveCliArgsFromVSCodeExecutablePath(vscode, { reuseMachineInstall: true });
for (const name of names) {
  const profile = [
    `--extensions-dir=${join(root, '.vscode-test', 'debugger-extensions', name)}`,
    `--user-data-dir=${join(root, '.vscode-test', 'user-data')}`,
  ];
  execFileSync(cli, [...profile, '--install-extension', EXTENSIONS[name], '--force'], { stdio: 'inherit' });
  execFileSync(cli, [...profile, '--list-extensions', '--show-versions'], { stdio: 'inherit' });
}
