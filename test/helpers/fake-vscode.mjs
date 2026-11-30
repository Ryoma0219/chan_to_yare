// VS Code の API のうち、拡張が使うところだけを真似る。端末に打たれた文字を記録する
export function fakeVscode({ terminals = [[11, 'zsh'], [12, 'claude']], folder = '/w', focused = true, nextPid = 99, appRoot = '/Applications/Visual Studio Code.app/Contents/Resources/app' } = {}) {
  const sent = new Map();
  const shown = [];
  const created = [];
  const term = (pid, name) => {
    sent.set(pid ?? 'pending', []);
    return {
      name,
      // pid が null の端末は、シェルがまだ起動していない (processId がいつまでも決まらない)
      processId: pid == null ? new Promise(() => {}) : Promise.resolve(pid),
      show: (preserveFocus) => shown.push([pid ?? 'pending', preserveFocus]),
      sendText: (text, addNewLine) => sent.get(pid ?? 'pending').push([text, addNewLine]),
    };
  };
  const vscode = {
    window: {
      terminals: terminals.map(([pid, name]) => term(pid, name)),
      state: { focused },
      createTerminal: (opts) => {
        created.push(opts);
        const t = term(nextPid, opts.name);
        vscode.window.terminals.push(t);
        return t;
      },
    },
    workspace: {
      workspaceFile: undefined,
      workspaceFolders: folder ? [{ uri: { fsPath: folder, scheme: 'file' } }] : undefined,
    },
    env: { appName: 'Visual Studio Code', appRoot },
  };
  return { vscode, sent, shown, created };
}
