// launchd の plist をテンプレート (launchd/<LABEL>.plist.template) から作る。
// install.sh が bin/render-plist.mjs 経由で使う。値はパスなので XML エスケープしてから埋める。

export const LABEL = 'com.ryoma0219.cc-dashboard';

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
const escapeXml = (s) => String(s).replace(/[&<>"']/g, (c) => ESCAPES[c]);

export function renderPlist(template, { node, repo, log, path }) {
  const values = { NODE: node, REPO: repo, LOG: log, PATH: path };
  const out = template.replace(/__([A-Z]+)__/g, (m, key) => (values[key] == null ? m : escapeXml(values[key])));
  const left = out.match(/__[A-Z]+__/);
  if (left) throw new Error(`placeholder not filled: ${left[0]}`);
  return out;
}
