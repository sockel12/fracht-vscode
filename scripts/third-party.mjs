// Writes LICENSE_THIRD_PARTY.txt from the packages that package-lock.json marks as needed at run
// time, which esbuild bundles into dist/extension.js. With --check, fails if the file is not current.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FILE = 'LICENSE_THIRD_PARTY.txt';
const LICENSE_FILE = /^(licen[cs]e|copying|notice|thirdpartynotices)(\.(md|txt))?$/i;

const TITLE = 'Third-party software in fracht for Visual Studio Code';
const INTRODUCTION = `${TITLE}
${'='.repeat(TITLE.length)}

The file dist/extension.js of the extension contains the software listed
below. Each entry names its license and where its source code is. The texts
of the licenses follow each entry, as the packages ship them.

This file is written by \`npm run third-party\`. Do not edit it.
`;

function repositoryUrl(repository) {
  const url = typeof repository === 'string' ? repository : repository?.url;
  if (url === undefined) {
    return undefined;
  }
  return url
    .replace(/^git\+/, '')
    .replace(/^git:\/\//, 'https://')
    .replace(/^ssh:\/\/git@github\.com\//, 'https://github.com/')
    .replace(/\.git$/, '');
}

function components() {
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
  const problems = [];
  const result = [];
  for (const [location, entry] of Object.entries(lock.packages)) {
    if (location === '' || entry.dev === true) {
      continue;
    }
    const manifest = JSON.parse(readFileSync(join(location, 'package.json'), 'utf8'));
    const texts = readdirSync(location)
      .filter((name) => LICENSE_FILE.test(name))
      .sort()
      .map((name) => ({ name, body: readFileSync(join(location, name), 'utf8').replace(/\r\n/g, '\n').trimEnd() }));
    const url = repositoryUrl(manifest.repository) ?? manifest.homepage;
    if (texts.length === 0) {
      problems.push(`${manifest.name} ${manifest.version} has no license file in ${location}`);
    }
    if (typeof manifest.license !== 'string') {
      problems.push(`${manifest.name} ${manifest.version} names no license in its package.json`);
    }
    if (url === undefined) {
      problems.push(`${manifest.name} ${manifest.version} names no repository or homepage`);
    }
    result.push({ name: manifest.name, version: manifest.version, license: manifest.license, url, texts });
  }
  if (problems.length > 0) {
    throw new Error(problems.join('\n'));
  }
  const key = (component) => `${component.name} ${component.version}`;
  return result.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

function render(list) {
  const entries = list.map((component) => {
    const heading = `${component.name} ${component.version}`;
    const texts = component.texts.map((text) => `--- ${text.name} ---\n\n${text.body}\n`).join('\n');
    return `${heading}\n${'-'.repeat(heading.length)}\n\nLicense: ${component.license}\nSource: ${component.url}\n\n${texts}`;
  });
  return `${INTRODUCTION}\n\n${entries.join('\n\n')}`;
}

const contents = render(components());
if (process.argv.includes('--check')) {
  let current = '';
  try {
    current = readFileSync(FILE, 'utf8');
  } catch {
    // A missing file is out of date like any other.
  }
  if (current !== contents) {
    console.error(`${FILE} is out of date; run \`npm run third-party\``);
    process.exit(1);
  }
} else {
  writeFileSync(FILE, contents);
  console.log(`${FILE}: ${String(contents.length)} bytes`);
}
