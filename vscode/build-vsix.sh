#!/bin/bash
# vscode/ の拡張を .vsix に固める。vsce などの依存は使わず、zip で必要なファイルだけを並べる。
#
#   vscode/build-vsix.sh <出力先.vsix>
set -euo pipefail

OUT="${1:?usage: vscode/build-vsix.sh <out.vsix>}"
SRC="$(cd "$(dirname "$0")" && pwd -P)"
case "$OUT" in /*) ;; *) OUT="$(pwd -P)/$OUT" ;; esac

VERSION="$(node -p 'require(process.argv[1]).version' "$SRC/package.json")"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

mkdir "$STAGE/extension"
cp "$SRC/package.json" "$SRC/extension.js" "$SRC/handler.js" "$SRC/server.js" "$STAGE/extension/"

cat > "$STAGE/extension.vsixmanifest" <<EOF
<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
  <Metadata>
    <Identity Language="en-US" Id="companion" Version="$VERSION" Publisher="chan-to-yare" />
    <DisplayName>Chan to Yare companion</DisplayName>
    <Description xml:space="preserve">Lets the Chan to Yare dashboard focus, type into, and open VS Code terminals running Claude Code.</Description>
    <Categories>Other</Categories>
    <Properties>
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value="^1.75.0" />
      <Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="ui" />
    </Properties>
  </Metadata>
  <Installation>
    <InstallationTarget Id="Microsoft.VisualStudio.Code" />
  </Installation>
  <Dependencies />
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" />
  </Assets>
</PackageManifest>
EOF

cat > "$STAGE/[Content_Types].xml" <<'EOF'
<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension=".json" ContentType="application/json" />
  <Default Extension=".js" ContentType="application/javascript" />
  <Default Extension=".vsixmanifest" ContentType="text/xml" />
</Types>
EOF

rm -f "$OUT"
(cd "$STAGE" && zip -qrX "$OUT" '[Content_Types].xml' extension.vsixmanifest extension)
