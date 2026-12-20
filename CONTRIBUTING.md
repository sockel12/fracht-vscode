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
language server tests against it, and to add a run in `test/real/` that creates
a package with `fracht new`, builds and lints it, and checks the Problems view and
`compile_commands.json` (the lint test skips visibly without clang-tidy in
`CLANG_TIDY` or `PATH`). Each run works on a copy of
`test/fixtures/workspace` in its own scratch directory. On Linux, run them under
`xvfb-run`.

Debugging is tested with stand-ins: `test/stand-in-debugger/` is a tiny extension
that the tests install three times, under the ids of CodeLLDB, C/C++ and lldb-dap,
each with its debug type; it records the configuration it is started with and
ends the session. The run with Even Better TOML has none of them, for the case of
no debugger. To debug with real debuggers, copy installed debugger extensions into
`.vscode-test/debugger-extensions/codelldb/` and `.vscode-test/debugger-extensions/cpptools/`
(each directory is the extensions directory of its run), and set
`FRACHT_TEST_REAL_DEBUGGERS=codelldb,cpptools` together with `FRACHT_TEST_FRACHT`:
`test/real-debugger/` then stops at a breakpoint in `main` and in a test, reads a
variable and runs to the end, once with each.

The Testing view is tested with fake test programs: the fake fracht's `test --no-run` writes,
for each googletest test program, a small script (`test/fake-fracht/googletest.ts`) that lists
and runs tests by replaying what real googletest programs printed
(`test/fake-fracht/googletest/<version>/`), including a failing test, a slow one and one that
crashes. With `FRACHT_TEST_FRACHT`, `test/real-tests/` runs the Testing view against real builds
of two packages, one with the newest and one with the oldest googletest that fracht embeds; with
`FRACHT_TEST_REAL_DEBUGGERS` as well, it also debugs a test with the first debugger named there.

Workspace trust cannot be tested this way: VS Code trusts every workspace when
it runs tests. Try it by hand in a folder outside any folder you trust.

To try the extension, press F5 in VS Code. _Extension with the fake fracht_ opens
`test/fixtures/workspace` in an Extension Development Host with the fake fracht
first in `PATH`; _Extension with the fracht in PATH_ uses yours.

## Layout

| Path                           | What                                                                                                                                                                                                                                                                                                                       |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/core/`                    | Pure logic, no `vscode` and no input or output (ESLint enforces it). Unit-tested.                                                                                                                                                                                                                                          |
| `src/process.ts`               | Running a program and looking at files, in plain Node.                                                                                                                                                                                                                                                                     |
| `src/*.ts`                     | The shell: wires the core to VS Code. `FrachtExtension` owns everything that lives on.                                                                                                                                                                                                                                     |
| `syntaxes/`                    | The TOML grammar for fracht's files.                                                                                                                                                                                                                                                                                       |
| `package.json`                 | Also the problem pattern `fracht-compiler`; a unit test keeps it equal to `src/core/compilerMessages.ts`.                                                                                                                                                                                                                  |
| `test/unit/`                   | `node:test` tests of the core.                                                                                                                                                                                                                                                                                             |
| `test/integration/`            | Mocha tests inside VS Code, one or more per feature.                                                                                                                                                                                                                                                                       |
| `test/stand-in-debugger/`      | The stand-in debugger extension, and `write.ts`, which installs it under an id.                                                                                                                                                                                                                                            |
| `test/real-debugger/`          | Debugging with real debugger extensions, run only when `FRACHT_TEST_REAL_DEBUGGERS` is set.                                                                                                                                                                                                                                |
| `test/fake-fracht/`            | The fake fracht: answers `--version`, serves a minimal language server over stdio, replays the JSON messages of a real fracht for `build`, `test --no-run` and `tidy`, describes the package for `metadata`, stands in for `run`, writes `compile_commands.json` for `compdb`, and logs every call to `FAKE_FRACHT_CALLS`. |
| `test/fake-fracht/samples/`    | What fracht 0.4.0 printed with `--message-format json`, for the unit tests and the fake. `node scripts/message-samples.mjs <fracht> [<g++>]` writes them again.                                                                                                                                                            |
| `test/real/`                   | Tests against a real fracht, run only when `FRACHT_TEST_FRACHT` is set.                                                                                                                                                                                                                                                    |
| `test/real-tests/`             | The Testing view against a real fracht and real googletest builds, run only when `FRACHT_TEST_FRACHT` is set.                                                                                                                                                                                                              |
| `test/fake-fracht/googletest/` | What test programs with each googletest that fracht embeds printed: lists, runs, a crash. `node scripts/googletest-samples.mjs <fracht>` writes them again from `test/fixtures/googletest/sample_test.cpp`.                                                                                                                |
| `scripts/`                     | Build, third-party notice, fake fracht for F5, message samples.                                                                                                                                                                                                                                                            |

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
