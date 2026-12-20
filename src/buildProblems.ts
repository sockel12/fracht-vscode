import { taskCommandInfo, type FrachtCommand } from './core/frachtCommands';

// Turns the output of a fracht task into problems. Today VS Code's problem matcher `$fracht`
// reads the compiler's text; fracht's JSON messages can replace this behind the same interface.
export interface BuildProblems {
  problemMatchers(command: FrachtCommand): string[];
}

export const compilerTextProblems: BuildProblems = {
  problemMatchers: (command) => (taskCommandInfo(command).compilerMessages ? ['$fracht'] : []),
};
