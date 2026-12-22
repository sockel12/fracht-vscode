# fracht for Visual Studio Code

Support for [fracht](https://github.com/sockel12/fracht), a package manager and
build tool for C++ in the style of Cargo, in Visual Studio Code: build, test, run
and debug fracht packages, run their tests in the Testing view, see the
compiler's and clang-tidy's problems in the Problems view, and edit
`Fracht.toml` with fracht's own language server.

It needs fracht 0.4.0 or newer
([Installation](https://sockel12.github.io/fracht/getting-started/installation.html))
and runs on Linux and macOS. The extension is a preview: what it offers may
still change.

## Installation

From the Visual Studio Marketplace: search for **fracht** in the Extensions
view, or run

```console
$ code --install-extension sockel12.fracht
```

From a release, for example in VS Code builds without the Marketplace: download
`fracht-<version>.vsix` from
[the releases](https://github.com/sockel12/fracht-vscode/releases), then either
run **Extensions: Install from VSIX...** from the Command Palette and pick the
file, or run

```console
$ code --install-extension fracht-<version>.vsix
```

To check that the file was built by this repository's release workflow:
`gh attestation verify fracht-<version>.vsix --repo sockel12/fracht-vscode`.

## Features

### Which workspaces it acts in

A workspace folder is a fracht project if it has a `Fracht.toml` at its top or
exactly one level below it (`<folder>/Fracht.toml` or
`<folder>/<dir>/Fracht.toml`). Only then does the extension activate for the
folder and look for packages; in a project, it finds every package, however
deep it lies, except those in hidden directories, `node_modules`, `.git`, and
the `build/`, `vendor/` and `upstream/` of another package. A new `Fracht.toml` at
the top or one level below makes a folder a project without a reload, and
deleting the last one ends it.

In a folder that is not a project, the extension does nothing: no status bar
entry, no entries in the Testing view, no background refresh of compile
commands, and no messages about fracht. That is so that manifests that lie
deeper, as test fixtures or templates, do not wake it. Opening a `Fracht.toml`
or fracht's `config.toml` there still gives you the language server, with the
language status, for that file.

If your package lies deeper, open that folder, or add it to the workspace as a
folder of its own (**File: Add Folder to Workspace...**).

### Commands and tasks

In the Command Palette under **fracht**, for the package of the file you are in
(or one you pick when that is not clear), each run as a task in the terminal panel,
where it shows fracht's own output and can be stopped and run again:

| Command                            | Runs                                                                     |
| ---------------------------------- | ------------------------------------------------------------------------ |
| Build, Test                        | `fracht build`, `fracht test`, with the selected profile and target      |
| Run, Run with Arguments...         | builds, then `fracht run --bin <name>`; see [Run](#run)                  |
| Debug                              | builds, then debugs a program or test program; see [Debug](#debug)       |
| Clean                              | `fracht clean`                                                           |
| Format, Check Formatting           | `fracht fmt`, `fracht fmt --check`                                       |
| Lint (tidy)                        | `fracht tidy`, with the selected profile and target                      |
| Write Compile Commands             | `fracht compdb`, with the selected profile and target                    |
| Doctor                             | `fracht doctor`, with the selected target                                |
| Fetch, Update, Vendor Dependencies | `fracht fetch`, `fracht update`, `fracht vendor`                         |
| Show Dependency Tree               | `fracht tree`                                                            |
| Package                            | `fracht package`                                                         |
| Add Dependency                     | `fracht add <name>[@<requirement>] [--dev]`, after asking for each part  |
| Remove Dependency                  | `fracht remove <name>`, picked from the manifest's dependencies          |
| New Package                        | `fracht new <name> [--lib]` in a folder you pick, then offers to open it |
| Init Package in Folder             | `fracht init` in the workspace folder                                    |

`publish` and `yank` are not offered: they act on a registry and cannot be undone.

The task type `fracht` is available in `tasks.json`; **Build** is a build task
and **Test** a test task, so the usual shortcuts run them:

```json
{
  "type": "fracht",
  "command": "build",
  "args": ["-j", "4"],
  "profile": "release",
  "target": "aarch64-linux-gnu",
  "package": "libs/zip"
}
```

A `run` task runs `fracht run` with the selected profile and target, and `args` as
fracht takes them: `"args": ["--bin", "zip", "--", "archive.zip"]` runs the program
`zip` with the argument `archive.zip`. Its build reports to the terminal only; to
get the Problems view too, give it `"dependsOn"` with a `build` task of yours.

Only `command` is required. `profile` and `target` default to the ones selected
for the package, and `package` to the package of the active editor. The arguments
go to fracht as they are, never through a shell. A `build`, `test` or `tidy` task
from `tasks.json` fills the Problems view as below; leave out `problemMatcher`
there: a matcher reads the terminal as well, and each problem then appears twice.

For tasks of your own that run fracht without JSON messages, the problem matcher
`$fracht` reads compiler and clang-tidy messages from the terminal (on Linux,
VS Code 1.101 and older left the Problems view empty with it in our tests).

### Problems

**Build**, **Test** and **Lint** run fracht with `--message-format json` and put
what it reports into the Problems view: each error and warning of the compiler
or clang-tidy at its place, with the warning flag or the check as its code, and
its notes as related locations. The terminal shows what fracht would show there
itself, with the words `error`, `warning` and `note` in color.

- After each build the list is the complete one for the package, including the
  warnings of files that were not compiled again; a fixed warning goes away.
- **Test** builds the tests with `fracht test --no-run` first, and runs them with
  `fracht test` when that succeeded, both in one task, with googletest's colors
  (`GTEST_COLOR=yes`, left out when `NO_COLOR` is set).
- Lint findings (source `clang-tidy`) and build problems (`fracht build`,
  `fracht test`) are kept apart: a build leaves the lint findings alone, and the
  other way round.
- A build that you stop adds what it reported so far and removes nothing; the
  next complete one sets the list right. Stopping a task stops fracht and the
  compilers it started, also when the window closes.
- **Clean** clears the build problems of the package. A package that is gone,
  or whose folder you close, leaves no problems behind.
- A linker error has no place in a file: the terminal shows it, and the task
  fails. The same holds for fracht's own errors, except a mistake in
  `Fracht.toml`, which the language server reports as you type.

### Run

**fracht: Run** builds the package as **Build** does, with its problems in the
Problems view, and when the build succeeded, runs the program with `fracht run`
in a terminal of its own, which gets the focus: the program can read what you
type, and has colors and the size of the panel. It starts in the package
directory, with the environment of VS Code, as `fracht run` there would start it.

- With several programs, it asks which one, with the one you ran last first.
- **fracht: Run with Arguments...** asks for the arguments of the program, as in
  a shell (quotes and `\` work, nothing is expanded), and remembers them per
  package and program; **Run** and **Debug** use them from then on.
- A library has nothing to run; the message says so in fracht's words.
- With a target selected, `fracht run` gets `--target` too; if this machine
  cannot execute the program, fracht says so.

### Debug

**F5** starts the program or test program that was debugged last in the package,
without a question; it asks only when there is none yet or the last one no longer
exists, and a package with just one program and no test program is never asked.
**fracht: Debug** always asks for a program or a test program of the package (the
last one first), so that you can switch; its choice is the one F5 starts from then
on. In a workspace, each package keeps its own last one. F5 works while a C or C++
file or `Fracht.toml` is the active editor. Either way fracht builds it (a test
program with `fracht test --no-run --test <name>`), reads its path from `fracht metadata`, and starts the debugger on it: in the
package directory, with the arguments of **Run with Arguments**. A failed build
starts nothing.

The debugger is an extension you install; this one brings none:
[CodeLLDB](https://marketplace.visualstudio.com/items?itemName=vadimcn.vscode-lldb),
[C/C++](https://marketplace.visualstudio.com/items?itemName=ms-vscode.cpptools)
or [LLDB DAP](https://marketplace.visualstudio.com/items?itemName=llvm-vs-code-extensions.lldb-dap).
The setting `fracht.debug.debugger` chooses; `auto` takes the first installed of
CodeLLDB, LLDB DAP, C/C++ on macOS, and C/C++ (if `gdb` is in `PATH`), LLDB DAP,
CodeLLDB on Linux. The program gets the integrated terminal, except with C/C++ on
macOS, where its output goes to the Debug Console and it cannot read input.

On Linux:

- C/C++ debugs with the `gdb` in `PATH`; without one, fracht says so and starts
  nothing.
- LLDB DAP works with `lldb-dap` 18 and newer, and looks for it in `PATH`.
  Ubuntu 24.04's `lldb` package installs it only as `lldb-dap-18`; set
  `lldb-dap.executable-path` to `/usr/bin/lldb-dap-18`.
- CodeLLDB comes last: CodeLLDB 1.12.3 crashes when it shows the variables of a
  googletest test built with GCC, the usual compiler there; C/C++ with gdb and
  LLDB DAP show them. Set `fracht.debug.debugger` to `codelldb` to use it anyway.
- In a container, LLDB DAP cannot start the program under Docker's default
  seccomp profile (`personality set failed: Operation not permitted`); start the
  container with `--security-opt seccomp=unconfined`. C/C++ with gdb and CodeLLDB
  need no extra rights.

In `launch.json`, the type `fracht` names the program by its name and leaves the
paths and the debugger to the extension:

```json
{
  "type": "fracht",
  "request": "launch",
  "name": "Debug zip",
  "program": "zip",
  "args": ["archive.zip"],
  "cwd": "${workspaceFolder}",
  "env": { "ZIP_LEVEL": "9" },
  "profile": "dev",
  "package": "libs/zip"
}
```

All but `type`, `request` and `name` may be left out: without `program` (with
`"test": true` a test program) the program debugged last is started, or asked for
if there is none, `profile` is the selected one, `package` the package of the
active editor. **F5** without a `launch.json` offers fracht among the debuggers
and then does the same; the Run and Debug view
also lists a configuration per program and test program of each package.

**Environment.** `fracht run` and `fracht test` give a program the variables that
a `[run.env]` table of the package or of its dependencies declares, and those of a
`[conan]` installation, such as `QT_PLUGIN_PATH`. Every program that the extension
starts itself gets the variables that `fracht metadata` reports under
`run-environment`, added to the environment it would have had: the programs that a
debugger starts (**fracht: Debug**, a `fracht` configuration, a test debugged from the
Testing view), the tests that the Testing view runs, and the googletest programs it
runs to list their tests. (**fracht: Run** and the tasks go through `fracht`, which
sets them itself.) The debugger gets them as `env` for CodeLLDB and LLDB DAP, as
`environment` for C/C++; a variable that you write under `env` in your own `launch.json`
configuration wins over fracht's value of the same name, and the others of both are
set. The extension reads them after the build, so that a Conan install that the build
ran is included; the listing of a package's tests uses the metadata read before it.
This needs fracht 0.6.0 or newer; with an older fracht, with no variables, or when
fracht could not read the dependencies (it then reports the package's own `[run.env]`
only), nothing is added.

fracht's values reach the program exactly as `fracht run` gives them: the extension adds them
after VS Code has replaced variables such as `${workspaceFolder}` and `${env:NAME}` in the debug
configuration, so a value that contains such text, from the `[run.env]` of a dependency for
example, is not replaced, and `${command:...}` in it runs nothing. The variables you write under
`env` in your own `launch.json` configuration are replaced by VS Code as usual.

A program built for another target is not debugged: it runs on a machine of that
target. The release profile builds without debug information unless the
manifest says `debug = true` under `[profile.release]`; breakpoints and variables
then work only partly.

### Tests

The Testing view shows the tests of every fracht package in the workspace: the
package (when the workspace has several), its test programs, and for a program
with googletest its suites and tests. Typed tests show their `TypeParam`,
value-parameterized ones their `GetParam()`; a disabled test (`DISABLED_`) is
marked as such and runs only when you run it by itself. Each googletest test has
its file and line, so the gutter of the test file has a run button at each test.

**When it builds.** The test programs come from `fracht metadata` at once, without
a build. A test program that is built already is asked for its tests
(`--gtest_list_tests`, which runs no test). One that is not built yet is built
when you expand or run it, with `fracht test --no-run --message-format json` and
the selected profile and target, as a task named _build tests_: its compiler
errors and warnings go to the Problems view, and its terminal does not come to
the front. **Refresh Tests** builds the tests of every package and lists them
again. Nothing else builds.

**Running.** A run builds first; a failed build marks the tests you chose as
errored, says that the errors are in the Problems view, and runs nothing. Then
the extension starts the test program itself, as `fracht test` starts it: in the
package directory, with the environment of VS Code, with a googletest filter for
the tests you chose. Each test reports when it ends, with its duration, so a long
run shows its progress. A failure is shown at the line googletest names, with
expected and actual as a diff for `EXPECT_EQ` and its kind; the program's output
is in the Test Results.

- A test program that crashes or is killed fails the test that was running, with
  what it printed and how it ended (`it was ended by signal SIGABRT`); the tests
  after it get no result.
- **Stop** stops the build, or the test program together with what it started.
- Packages and test programs run one after the other, as `fracht test` runs them.
- A test program without googletest is one test: it passes when it exits with 0.
- With a target selected, a test program that this machine cannot execute is
  reported in fracht's words: it was built for that target and cannot run here.

**Debugging.** The _Debug_ profile runs the chosen tests under the debugger that
`fracht.debug.debugger` chooses (see [Debug](#debug)), with the googletest filter
as the program's arguments. The program's output goes to the debugger's
terminal; when the session ends, each googletest test gets its result from
googletest's result file. A test program without googletest gets no result
under the debugger. A program built for a target is not debugged.

**Keeping it current.** When `Fracht.toml` changes, a file in a `tests/`
directory is created or deleted, a package appears or goes, or you select another
profile or target, the test programs are read again at once. The tests inside a
test program change with a build: one from the Testing view, a **Build** or
**Test** task, or **Refresh Tests**. A test you add to a source file appears
after the next build.

Only googletest programs are split into tests; programs with Catch2, doctest or
their own `main` run as one test each. **fracht: Test** still runs all tests as a
task in the terminal.

### Workspaces

A `Fracht.toml` with a `[workspace]` table, the top of a fracht workspace, lists
member packages that share one `Fracht.lock` and one `build/`. This needs fracht
0.6.0 or newer; with an older fracht, or in a folder without such a table,
nothing here applies and every `Fracht.toml` is a package, as before. With an
older fracht, a folder that does use a workspace gets one message per session
that says so and names the version found; the older fracht cannot read those
manifests, so their packages show errors until you update it.

- **Members.** The extension asks `fracht metadata` at the top for the members,
  so globs and `exclude` count as fracht reads them, and a member may lie at any
  depth (`libs/core`). A package that `exclude` leaves out is a package of its
  own.
- **A top without `[package]`** is a workspace, not a broken package: it has no
  programs and no tests, and no message is shown for it. A top that is a package
  is a member as well.
- **Each member behaves as a package does**: its programs and tests are in Run and
  Debug and in the Testing view, its tasks run in its directory, and its
  dependency commands act on it. Paths of programs and tests come from
  `fracht metadata`, below the top's `build/`.
- **Commands for the whole workspace.** The top is one more entry in the package
  picker and in the task list, such as `build (shop)`; a command there acts on
  every member, as `fracht build` does at the top. **Add Dependency**, **Remove
  Dependency** and **Package** act on one member, so the picker does not offer the
  top for them. For a top that is a package too, `build`, `test` and the other
  tasks of that directory act on the whole workspace; use a member's directory
  to act on one member.
- **Profile and target** are one choice for the whole workspace, as the build
  directory is one: choosing them in a member changes them for all.
- **One compile database.** The refresh of `compile_commands.json` runs
  `fracht compdb --offline` once, at the top, and the file is the one in
  `build/` at the top; a change in any member asks for that one refresh. When the
  Microsoft C/C++ extension offers to set `C_Cpp.default.compileCommands`, it
  names that file. clangd finds it by itself, as it lies in `build/` of a
  directory above every member.
- **Members change** when the top's `Fracht.toml` changes or a `Fracht.toml` is
  created or deleted.

### Profile and target

**fracht: Select Profile** (`dev` or `release`) and **fracht: Select Target** (a
target triple such as `aarch64-linux-gnu`, one used before, or none) are
remembered per package in the workspace. One status bar entry shows both, for
example `dev` or `release · aarch64-linux-gnu`, with the package's name in front
when the workspace has several; click it to change them.

### Compile commands

The extension keeps `build/compile_commands.json` current: when a source or
header file of a package is created, deleted or renamed, or its `Fracht.toml`
changes, it runs `fracht compdb --offline` in the background with the selected
profile and target, and once for a package that has no such file yet. With a
`Fracht.lock` in the package, it adds `--locked` and never changes that file; if
the lock would have to change, the refresh fails quietly, and the next build
brings both up to date. It never downloads anything for this: a dependency that is not on the machine yet makes the
refresh fail until you build. A failure shows as a warning on the status bar entry,
without a pop-up; the details are in the output channel `fracht`.

In a folder you trust, this refresh runs in the background without a command from you (unless `fracht.compileCommands.autoRefresh` is off), and
`fracht compdb` runs the `[[generate]]` steps of every package of the build and, with fracht 0.6.1
or newer, builds the programs of their `[build-dependencies]`. A dependency's code can run that
way; in a folder you do not trust, nothing of it runs (see below).

clangd finds `build/compile_commands.json` by itself. When the Microsoft C/C++
extension is installed and its setting `C_Cpp.default.compileCommands` points
elsewhere, the extension offers once to set it for the workspace folder.

### Language server and highlighting

- **fracht's language server** (`fracht lsp`) for `Fracht.toml`,
  `.fracht/config.toml`, and `config.toml` and `credentials.toml` in the fracht
  home directory (`FRACHT_HOME`, else `~/.fracht`): fracht's diagnostics,
  completion and hover in these files.
- **Highlighting** of these files as TOML, with no other extension needed.
- **The fracht version in use**, in the language status of these files (the `{}`
  item in the status bar), with the state of the language server.
- **fracht: Restart Language Server** checks fracht again and restarts the server.

The extension sends nothing anywhere: no telemetry, no update checks.

## Requirements

- fracht 0.4.0 or newer; see
  [Installation](https://sockel12.github.io/fracht/getting-started/installation.html).
  The extension uses `fracht` from `PATH`, or the program that `fracht.path`
  names. If it finds no fracht, or one that is too old, it says so once and does
  nothing else.
- Visual Studio Code 1.91 or newer, on Linux or macOS.

## Settings

| Setting                              | Default | Meaning                                                                                    |
| ------------------------------------ | ------- | ------------------------------------------------------------------------------------------ |
| `fracht.path`                        | empty   | The fracht program, as an absolute path (`~/` is expanded). Empty: `fracht` from `PATH`.   |
| `fracht.compileCommands.autoRefresh` | `true`  | Keep `build/compile_commands.json` current in the background.                              |
| `fracht.debug.debugger`              | `auto`  | The debugger extension: `auto`, `codelldb`, `cpptools` or `lldb-dap`; see [Debug](#debug). |

## Workspaces you do not trust

A build compiles the workspace's code, runs the `[[generate]]` steps of its packages, may run CMake
projects of its dependencies, and may download what its manifest names. In a workspace you have
not trusted, the extension therefore runs no fracht command, offers no task, runs
and debugs no program and does not refresh compile commands; the commands are hidden and the status bar
entry is not shown. The Testing view shows a single item, _fracht tests_, with
the message that the tests appear once you trust the workspace; it cannot run. The language server and highlighting work as usual, and
`fracht.path` is taken from your user settings only, so that a workspace cannot
choose the program the extension starts.

## Highlighting and formatting

fracht's files have their own language, _TOML (fracht)_ (`fracht-toml`), with
the extension's own TOML grammar. With Even Better TOML installed, that means:
Even Better TOML keeps every other `.toml` file; it does not check fracht's
files, so a mistake is reported once, by fracht; and its formatter does not
format them.

To have Even Better TOML treat `Fracht.toml` as TOML after all, add to your settings:

```json
"files.associations": { "Fracht.toml": "toml" }
```

Then Even Better TOML highlights and formats the file, and fracht's language
server and the version in the status bar still work, since they go by the file's
path. A TOML syntax mistake is then reported twice, once by each.

## License

Licensed under either of

- the Apache License, Version 2.0 ([LICENSE_APACHE.txt](LICENSE_APACHE.txt))
- the MIT license ([LICENSE_MIT.txt](LICENSE_MIT.txt))

at your option. The extension contains third-party software; see
[LICENSE_THIRD_PARTY.txt](LICENSE_THIRD_PARTY.txt).

### Contributions

Unless you explicitly state otherwise, any contribution intentionally
submitted for inclusion in this project by you, as defined in the Apache-2.0
license, shall be dual licensed as above, without any additional terms or
conditions.
