import * as path from 'node:path';

// Whether C_Cpp.default.compileCommands already leads to `wanted`, given the folder that
// ${workspaceFolder} stands for. The setting can be one path or a list of them.
export function pointsTo(setting: unknown, wanted: string, workspaceFolder: string): boolean {
  const values = Array.isArray(setting) ? setting : [setting];
  return values.some((value) => {
    if (typeof value !== 'string' || value.trim() === '') {
      return false;
    }
    const expanded = value.trim().replaceAll('${workspaceFolder}', workspaceFolder);
    const resolved = path.resolve(workspaceFolder, expanded);
    const file =
      path.basename(resolved) === 'compile_commands.json' ? resolved : path.join(resolved, 'compile_commands.json');
    return path.normalize(file) === path.normalize(wanted);
  });
}

export function settingValueFor(compileCommands: string, workspaceFolder: string): string {
  const relative = path.relative(workspaceFolder, compileCommands);
  return relative.startsWith('..') || path.isAbsolute(relative)
    ? compileCommands
    : `\${workspaceFolder}/${relative.split(path.sep).join('/')}`;
}
