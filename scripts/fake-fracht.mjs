// Writes .vscode-test/fake-fracht/fracht for trying the extension without a fracht 0.4.0.
// Needs `tsc -p tsconfig.test.json` first. Arguments: [version] [serve|crash].
import { createRequire } from 'node:module';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { writeFakeFracht } = require('../out/test/fake-fracht/launcher.js');

const [version = '0.4.0', lsp = 'serve'] = process.argv.slice(2);
const program = writeFakeFracht(join(import.meta.dirname, '..', '.vscode-test', 'fake-fracht'), { version, lsp });
console.log(`${program}: fracht ${version}, language server ${lsp}`);
