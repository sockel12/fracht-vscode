# Changelog

## Unreleased

- Starting a debug session asks `fracht metadata` once instead of twice when the
  program is known: a program named in the configuration, in a command or in the
  Run and Debug view, or the program that F5 starts again. It is read after the
  build, as before, so that what a Conan install adds to the run environment is
  included. The next start reads it again, so a changed `Fracht.toml` is seen.
  Without a program, and with a program that is gone, it is still read before
  and after the build. A program that the package does not have is now found
  after the build, not before; a test program that does not exist is reported
  as a failed build of it. With no debugger installed, nothing is asked at all.
- A save that touches `Fracht.toml`, or a checkout that changes many files, leads
  to one look at the packages after the changes have stopped for a quarter of a
  second, not one per change.

## 0.3.0 - 2026-12-23

- **F5** in a fracht package starts the program or test program that was debugged
  last in it, without asking; it asks only when there is none yet or it no longer
  exists. **fracht: Debug** still asks, the last one first, and its choice is the
  one F5 starts next. F5 also works while `Fracht.toml` is the active editor.
- The values of fracht's run environment (the `[run.env]` of a package and its
  dependencies, and Conan's environment) reach a debugged program exactly as
  `fracht run` gives them. VS Code no longer replaces `${...}` in them, so a
  value such as `${command:...}` from a dependency runs no command and
  `${env:...}` is not filled in. The `env` of your own `launch.json` is still
  replaced and still wins.
- One failed search for packages no longer stops the list of packages from being
  updated: it is logged, the last list stays, and the next change looks again.
- A failed refresh of `compile_commands.json` that threw instead of exiting with
  an error is logged and shown on the status bar entry, and no longer lost.
- The README says that, in a trusted folder, the background refresh of compile
  commands runs the `[[generate]]` steps and, with fracht 0.6.1 or newer, builds
  the programs of `[build-dependencies]`.

## 0.2.0 - 2026-12-22

- Every program the extension starts itself now gets the variables of the run
  environment that `fracht metadata` reports under `run-environment` (the
  `[run.env]` of the package and its dependencies, and the run environment of a
  `[conan]` installation), as `fracht run` and `fracht test` give them: programs
  debugged with **fracht: Debug**, a `fracht` configuration or the Testing view,
  tests run from the Testing view, and the listing of googletest tests. A variable
  in the `env` of your own debug configuration wins. It needs fracht 0.6.0 or
  newer and does nothing with older versions.
- fracht workspaces (a `Fracht.toml` with `[workspace]`, fracht 0.6.0 or newer):
  the members are the ones `fracht metadata` reports, at any depth, and a top
  without `[package]` is shown as a workspace instead of an error. Each member has
  its programs, tests, tasks and dependency tree as a package has; the top is one
  more entry in the package picker and the task list, where build, test, format
  and lint act on every member. Profile and target are chosen once for the
  workspace, and `compile_commands.json` is refreshed once, at the top, where
  fracht writes the one file of the workspace. A change of the top `Fracht.toml`
  refreshes the members. Nothing changes with older fracht versions or without a
  workspace. See the README section "Workspaces".
- A folder that uses a workspace, opened with a fracht older than 0.6.0, now gets
  one message per session that says workspaces need fracht 0.6.0 or newer and
  which version was found. Before, only the status bar and the Testing view
  showed errors, without a reason.

## 0.1.1 - 2026-12-21

- The extension now stays quiet in a workspace folder that is not a fracht
  project, one with no `Fracht.toml` at its top or one level below it: no
  status bar entry, no Testing view entries, no background refresh of compile
  commands and no messages about fracht, even if manifests lie deeper, as test
  fixtures or templates. Opening a `Fracht.toml` still starts the language
  server for that file. In a project, packages are found as before, however
  deep.

## 0.1.0 - 2026-12-21

The first version. It needs fracht 0.4.0 or newer and VS Code 1.91 or newer, on
Linux or macOS.

- fracht's language server (`fracht lsp`) for `Fracht.toml` and fracht's
  configuration files: diagnostics, completion and hover; highlighting of these
  files without any other extension; the fracht version in use in the language
  status.
- Commands in the Command Palette for building, testing, running, cleaning,
  formatting, linting, compile commands, dependencies, packaging and new
  packages, each run as a task; the task type `fracht` for `tasks.json`; the
  problem matcher `$fracht`.
- Build, Test and Lint fill the Problems view from fracht's JSON messages.
- Run and debug programs and test programs of a package, with CodeLLDB, C/C++
  or LLDB DAP (on Linux, C/C++ with gdb comes first); the debug type `fracht`
  for `launch.json`.
- The Testing view shows the test programs of every package and, for googletest,
  their suites and tests at their place in the source; it runs and debugs them
  with results per test, and builds only when asked.
- Profile and target selection in the status bar.
- `build/compile_commands.json` kept current in the background.
- In a workspace you do not trust, no fracht command runs.
