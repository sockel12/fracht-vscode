import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';

// Writes an extension with the id `<publisher>.<name>` into `directory` that runs this one.
export function writeStandIn(directory: string, id: string, type: string): string {
  const [publisher = '', name = ''] = id.split('.');
  const extension = path.join(directory, id);
  mkdirSync(extension, { recursive: true });
  writeFileSync(
    path.join(extension, 'package.json'),
    JSON.stringify({
      name,
      publisher,
      version: '0.0.1',
      engines: { vscode: '^1.91.0' },
      main: './extension.js',
      activationEvents: [`onDebugResolve:${type}`, 'onDebug'],
      contributes: { debuggers: [{ type, label: `stand-in for ${id}` }] },
    }),
  );
  // A copy and not a require: VS Code gives a module the API object of the extension it lies in.
  copyFileSync(path.join(__dirname, 'extension.js'), path.join(extension, 'extension.js'));
  return extension;
}
