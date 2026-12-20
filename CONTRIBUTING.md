# Contributing

## Build, test, try

You need Node.js 22 or newer. Everything is installed into this directory.

```console
$ npm ci
$ npm run build              # dist/extension.js, bundled by esbuild
$ npm run lint               # ESLint, type-aware
$ npm run format:check       # Prettier; `npm run format` rewrites
$ npm run typecheck
$ npm run test:unit          # the core, in plain Node
$ npm run test:integration   # in a real VS Code, downloaded into .vscode-test/
$ npm run third-party        # rewrites LICENSE_THIRD_PARTY.txt after a dependency changes
$ npm run package            # fracht.vsix
$ npm run ci                 # all of the above, as CI runs it
```

The integration tests run twice: in a VS Code with no other extension, and in one
with Even Better TOML (downloaded from the Marketplace). `FRACHT_VSCODE_VERSION`
picks the VS Code version (default `stable`; CI also runs the oldest one that
`engines.vscode` allows). They use a fake fracht from `test/fake-fracht/`; set
`FRACHT_TEST_FRACHT` to the path of a real fracht 0.4.0 or newer to run the
language server tests against it. On Linux, run them under `xvfb-run`.

To try the extension, press F5 in VS Code. _Extension with the fake fracht_ opens
`test/fixtures/workspace` in an Extension Development Host with the fake fracht
first in `PATH`; _Extension with the fracht in PATH_ uses yours.

## Layout

| Path                | What                                                                                   |
| ------------------- | -------------------------------------------------------------------------------------- |
| `src/core/`         | Pure logic, no `vscode` and no input or output (ESLint enforces it). Unit-tested.      |
| `src/process.ts`    | Running a program and looking at files, in plain Node.                                 |
| `src/*.ts`          | The shell: wires the core to VS Code. `FrachtExtension` owns everything that lives on. |
| `syntaxes/`         | The TOML grammar for fracht's files.                                                   |
| `test/unit/`        | `node:test` tests of the core.                                                         |
| `test/integration/` | Mocha tests inside VS Code, one or more per feature.                                   |
| `test/fake-fracht/` | The fake fracht: answers `--version` and serves a minimal language server over stdio.  |
| `scripts/`          | Build, third-party notice, fake fracht for F5.                                         |

## Rules

- Pure core, thin shell: what can be written without `vscode` is, in `src/core/`.
- Parse, don't validate: outside text and JSON become typed values at one place,
  with a typed error. No type assertions (`as`), no `any`, no non-null assertions.
- A command is a program and a list of arguments, never a string for a shell.
- Messages a user sees say what failed, why and what to do. Details go to the
  output channel `fracht`. A problem that persists is reported once.
- No global mutable state. `activate` creates one `FrachtExtension`, disposed on
  deactivation.
- Comments only for what the code cannot say.
- American English in everything a user reads.
- Dependencies: few, pinned exactly, from well-known publishers, with a license
  that allows bundling. Only `vscode-languageclient` at run time.

## Definition of done

- `npm run ci` passes, and CI is green on Ubuntu and macOS.
- Every rule in the core has a unit test, every feature an integration test.
- `README.md` describes what changed for a user.
- `LICENSE_THIRD_PARTY.txt` is current.
