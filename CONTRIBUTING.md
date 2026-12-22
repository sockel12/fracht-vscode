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

The VS Code profiles of the runs are in `.vscode-test/profiles`. VS Code puts a
socket there whose path must stay below 104 characters; in a checkout with a
longer path, VS Code does not start; `FRACHT_TEST_PROFILES` then names a short
directory, such as a symbolic link to `.vscode-test`, and the profiles go into
`profiles` below it. That directory `profiles` is emptied on every run; nothing
else in the one you name is touched. On macOS 27, the
terminal host of VS Code 1.91 keeps crashing (`ptyHost terminated unexpectedly`
in the log), so tasks that run in a terminal fail there; CI runs 1.91 on the
macOS of GitHub's runners, where it works.

Debugging is tested with stand-ins: `test/stand-in-debugger/` is a tiny extension
that the tests install three times, under the ids of CodeLLDB, C/C++ and lldb-dap,
each with its debug type; it records the configuration it is started with and
ends the session. The run with Even Better TOML has none of them, for the case of
no debugger. To debug with real debuggers, put the debugger extensions into
`.vscode-test/debugger-extensions/<name>/` for `codelldb`, `cpptools` and `lldb-dap`
(each directory is the extensions directory of its run): copy installed ones, or
let `node test/real-debugger/install-debuggers.mjs codelldb,cpptools` install them
from the Marketplace. Then set `FRACHT_TEST_REAL_DEBUGGERS=codelldb,cpptools` together
with `FRACHT_TEST_FRACHT`: `test/real-debugger/` stops at a breakpoint in `main` and
in a test, reads a variable and runs to the end, and checks that the program reads
standard input from its terminal, once with each.

On Linux, in Docker, all of it runs with one command:

```console
$ test/real-debugger/docker.sh fracht-0.4.0-aarch64-unknown-linux-musl.tar.gz [codelldb,cpptools,lldb-dap]
```

It builds the image `fracht-vsc-real-debuggers:24.04` (`FRACHT_TEST_UBUNTU=26.04`
for another Ubuntu) with Node.js, g++, gdb, lldb and what VS Code needs, copies the
checkout into a container, downloads VS Code and the debugger extensions there, and
runs the integration tests with the fake fracht, then with the given one and the
debuggers. With `lldb-dap` the container gets `--security-opt seccomp=unconfined`:
lldb turns off address space randomization for the program, which Docker's default
profile refuses. It prints one line per debugger and scenario at the end.

The workflow `real-debuggers.yml` runs it every week on x86_64, for Ubuntu 24.04
and 26.04, and on pull requests that change the trial or the debugging code. The
known CodeLLDB crash on the variables of a googletest test counts as expected on
Linux; the test fails once it no longer crashes.

Workspaces are tested with a fake fracht 0.6.0 in `test/workspaces/`. A run against a real
one is opt-in and is not part of CI, as no fracht 0.6.0 is released yet: set
`FRACHT_TEST_WORKSPACES_FRACHT` to the path of a fracht 0.6.0 or newer, and
`npm run test:real-workspaces` runs `test/real-workspaces/workspaces.test.ts` on a copy of
`test/fixtures/real-workspace` (a workspace with a top without `[package]`, two members that
share values and run environments with the top, a library with a program, googletest tests, and
an excluded package). It builds, runs tests, edits sources and reads the Problems view, so it
needs a C++ compiler and takes a few minutes. With `FRACHT_TEST_REAL_DEBUGGERS` set as for the
debuggers above, add `-- --label real-workspaces-codelldb` (a label per debugger) to also debug
the programs and tests of the members, and check the run environment the debugger starts them with.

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
| `images/`                      | The Marketplace icon, fracht's logo, drawn for this project and under its license (MIT OR Apache-2.0): `icon.svg` is the source, `icon.png` (256 × 256, transparent; the Marketplace takes no SVG) was made from it on macOS with `sips -s format png images/icon.svg --out images/icon.png`. Replace both together.       |
| `package.json`                 | Also the problem pattern `fracht-compiler`; a unit test keeps it equal to `src/core/compilerMessages.ts`.                                                                                                                                                                                                                  |
| `test/unit/`                   | `node:test` tests of the core.                                                                                                                                                                                                                                                                                             |
| `test/integration/`            | Mocha tests inside VS Code, one or more per feature.                                                                                                                                                                                                                                                                       |
| `test/workspaces/`             | Mocha tests of fracht workspaces, run with a fake that behaves as fracht 0.6.0 (`FAKE_FRACHT_VERSION`) in a workspace whose top has no package.                                                                                                                                                                            |
| `test/stand-in-debugger/`      | The stand-in debugger extension, and `write.ts`, which installs it under an id.                                                                                                                                                                                                                                            |
| `test/real-debugger/`          | Debugging with real debugger extensions, run only when `FRACHT_TEST_REAL_DEBUGGERS` is set; the Dockerfile and scripts that run it on Linux.                                                                                                                                                                               |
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

## Releasing

A release is a tag and two clicks; nothing reaches the Marketplace until a
person publishes the GitHub release.

1. In a pull request: set the version (`npm version 0.2.0 --no-git-tag-version`
   changes `package.json` and `package-lock.json`; only `major.minor.patch`, the
   Marketplace takes no `-beta` versions), and in `CHANGELOG.md` the heading
   `## 0.2.0 - 2027-01-15` with the day of the release above what changed.
   Merge it.
2. Tag the merge commit and push the tag:

   ```console
   $ git fetch origin && git tag v0.2.0 origin/main && git push origin v0.2.0
   ```

3. `.github/workflows/release.yml` checks that the tag, `package.json` and
   `CHANGELOG.md` agree (it stops with a message if not), runs all of CI, and
   creates a **draft** release with `fracht-0.2.0.vsix` (the package CI built),
   `SHA256SUMS`, a build attestation and the changelog section as notes.
4. Check the draft under Releases: read the notes, and try the `.vsix` in a
   VS Code apart from your own, then open a package with the same two flags:

   ```console
   $ code --user-data-dir /tmp/try/data --extensions-dir /tmp/try/extensions --install-extension fracht-0.2.0.vsix
   ```

5. Publish the draft. `.github/workflows/publish.yml` downloads that same
   `.vsix` from the release, checks its checksum, its version and that its
   attestation was made by `release.yml`, and publishes it with
   `vsce publish --oidc --packagePath`. The Marketplace shows the new version a
   few minutes later.

A wrong draft is deleted (and the tag with it) and made again; a published
version cannot be replaced on the Marketplace, only followed by a newer one.
While the version is below 1.0, `"preview": true` in `package.json` marks the
extension as a preview there; remove it with 1.0.

### One-time setup

Nothing is stored in the repository's secrets: the Marketplace trusts
`publish.yml` through GitHub's OIDC token ("Trusted Publishing"). The
Marketplace, the publisher and the policy cost nothing.

1. Sign in at <https://marketplace.visualstudio.com/manage> with a Microsoft
   account (a free one is enough) and choose **Create publisher**: **ID**
   `sockel12` (it is in `package.json` and cannot be changed later), **Name**
   the name shown on the Marketplace (it must be unique there). The other fields
   are optional.
2. In that publisher, open **Trusted Publishing**, expand **Create**, and enter:
   **Policy name** `Release workflow`, **Repository owner** `sockel12`,
   **Repository** `fracht-vscode`, **Workflow** `publish.yml`, **Environment**
   empty. Select **Create**.

Without the policy, the publish job fails with a message that names it. The
documentation does not say whether the very first version can be published
this way; if the first publish fails although the policy exists, upload that
release's `.vsix` once by hand on the publisher's page, and let the workflow publish every later version.

Sources: [Publishing Extensions](https://code.visualstudio.com/api/working-with-extensions/publishing-extension)
(Trusted Publishing; global Azure DevOps tokens, the old way, are retired on
2027-01-27) and [vsce](https://github.com/microsoft/vscode-vsce), as of
2026-12-20.

[Open VSX](https://open-vsx.org), the registry of VSCodium and similar editors,
could be added as a second step of `publish.yml` with `ovsx publish`; it is not
part of the release yet.

## Definition of done

- `npm run ci` passes, and CI is green. CI runs on Ubuntu. The integration tests on macOS are a
  workflow of their own, `macos.yml`, on every push to `main` and by hand
  (`gh workflow run macos.yml --ref <branch>`), because macOS runners are often not to be had; run
  it for a change of what differs on macOS, and see that it passed on the commit before a release tag.
- Every rule in the core has a unit test, every feature an integration test.
- `README.md` describes what changed for a user.
- `LICENSE_THIRD_PARTY.txt` is current.
