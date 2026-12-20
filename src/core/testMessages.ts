export interface Exit {
  readonly code: number | null;
  readonly signal: string | null;
}

export function describeExit(exit: Exit): string {
  if (exit.signal !== null) {
    return `it was ended by signal ${exit.signal}`;
  }
  return `it exited with code ${String(exit.code ?? 'unknown')}`;
}

// googletest exits with 1 when a test failed.
export function exitedNormally(exit: Exit): boolean {
  return exit.signal === null && (exit.code === 0 || exit.code === 1);
}

export const UNTRUSTED_TESTS =
  'fracht shows and runs no tests in a workspace you do not trust: they would build and run its code. Trust the workspace to see its tests.';

export function testBuildFailedMessage(packageName: string): string {
  return `\`fracht test --no-run\` failed for package \`${packageName}\`, so no test ran. The errors are in the Problems view and in the terminal of the task "build tests".`;
}

export function listFailedMessage(file: string, reason: string): string {
  return `The tests of ${file} cannot be listed: \`--gtest_list_tests\` ${reason}. Build the tests again with Refresh Tests in the Testing view.`;
}

// In the words of `fracht test` (crates/fracht/src/commands/build.rs).
export function cannotRunMessage(file: string, reason: string, target: string | undefined): string {
  const first = `cannot run ${file}: ${reason}`;
  return target === undefined
    ? first
    : `${first}\n  it was built for ${target} and cannot run on this machine; copy it to a machine of that target and run it there`;
}

// fracht's rule for a program it cannot start: not found while the file is there means a loader
// that is missing; ENOEXEC and, on macOS, EBADARCH (86) a program for another processor or system.
// Older versions of Node report ENOEXEC (8 on Linux and macOS) without its code, and all of them
// EBADARCH (86) so.
export function isForeignProgram(code: string | undefined, errno: number | undefined, fileExists: boolean): boolean {
  return code === 'ENOEXEC' || errno === -8 || errno === -86 || (code === 'ENOENT' && fileExists);
}

const BINARY_MAGICS = [
  [0x7f, 0x45, 0x4c, 0x46],
  [0xcf, 0xfa, 0xed, 0xfe],
  [0xce, 0xfa, 0xed, 0xfe],
  [0xca, 0xfe, 0xba, 0xbe],
  [0x4d, 0x5a],
];

// A program file the system refused is handed to /bin/sh: by posix_spawn on macOS, which then
// exits with 126, and by execvp of glibc, after which the shell fails to read it as a script.
export function ranThroughShell(exitCode: number | null, start: Uint8Array): boolean {
  const binary = BINARY_MAGICS.some((magic) => magic.every((byte, index) => start[index] === byte));
  return binary && (exitCode === 2 || exitCode === 126 || exitCode === 127);
}

export function interruptedMessage(exit: Exit): string {
  return `The test program ended while this test ran: ${describeExit(exit)}.`;
}

export function programFailedMessage(exit: Exit): string {
  return `The test program failed: ${describeExit(exit)}.`;
}

export function failedOutsideTestsMessage(exit: Exit): string {
  return `The test program failed although none of the tests it ran failed: ${describeExit(exit)}. Its output is in the Test Results.`;
}

export function stoppedBuildMessage(): string {
  return 'The build was stopped, so no test ran.';
}
