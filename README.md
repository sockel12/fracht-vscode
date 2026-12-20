# fracht for Visual Studio Code

Support for [fracht](https://github.com/sockel12/fracht), a package manager and
build tool for C++ in the style of Cargo, in Visual Studio Code.

## Features

- **fracht's language server** (`fracht lsp`) for `Fracht.toml`,
  `.fracht/config.toml`, and `config.toml` and `credentials.toml` in the fracht
  home directory (`FRACHT_HOME`, else `~/.fracht`): fracht's diagnostics,
  completion and hover in these files.
- **Highlighting** of these files as TOML, with no other extension needed.
  Other `.toml` files are left to whichever TOML extension you use.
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

| Setting       | Default | Meaning                                                                                  |
| ------------- | ------- | ---------------------------------------------------------------------------------------- |
| `fracht.path` | empty   | The fracht program, as an absolute path (`~/` is expanded). Empty: `fracht` from `PATH`. |

In a workspace you have not trusted, `fracht.path` is taken from your user
settings only, so that a workspace cannot choose the program the extension starts.

## Next to Even Better TOML

fracht's files get the language _TOML (fracht)_, so that Even Better TOML and
fracht do not both report the same mistake in them. Even Better TOML keeps every
other `.toml` file. Its formatter is not used on fracht's files.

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
