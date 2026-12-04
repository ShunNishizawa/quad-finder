#!/bin/bash
# QuadFinder をビルドして ~/Applications にインストールするスクリプト
set -e
cd "$(dirname "$0")"

[ -f "$HOME/.cargo/env" ] && source "$HOME/.cargo/env"

if ! xcode-select -p >/dev/null 2>&1; then
  echo "▶ Xcode Command Line Tools をインストールします。完了後にもう一度このスクリプトを実行してください。"
  xcode-select --install
  exit 1
fi
if ! command -v cargo >/dev/null 2>&1; then
  echo "▶ Rust をインストールします"
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
  source "$HOME/.cargo/env"
fi
if ! command -v npm >/dev/null 2>&1; then
  echo "✗ Node.js が見つかりません。https://nodejs.org からインストールしてから再実行してください。"
  exit 1
fi

echo "▶ 依存パッケージをインストール"
npm install

echo "▶ アプリをビルド（初回は数分かかります）"
npm run tauri build -- --bundles app

APP="src-tauri/target/release/bundle/macos/QuadFinder.app"
mkdir -p "$HOME/Applications"
rm -rf "$HOME/Applications/QuadFinder.app"
cp -R "$APP" "$HOME/Applications/"

echo "✓ ~/Applications/QuadFinder.app にインストールしました"
/System/Library/CoreServices/pbs -update || true
open "$HOME/Applications/QuadFinder.app"
