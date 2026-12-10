#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
# Stage only release inputs so an existing Windows sidecar or node_modules cannot leak into Linux.
if [[ ${1:-} != --staged ]]; then
  stage=$(mktemp -d)
  trap 'rm -rf -- "$stage"' EXIT
  mkdir -p "$stage/scripts" "$stage/apps/windows"
  cp scripts/build_linux.sh "$stage/scripts/build_linux.sh"
  cp backend_entry.py requirements.txt "$stage/"
  find backend core -name '*.py' -exec cp --parents '{}' "$stage/" \;
  cd apps/windows
  cp -a assets electron public src *.json *.ts *.html *.js *.cjs "$stage/apps/windows/"
  bash "$stage/scripts/build_linux.sh" --staged
  mkdir -p release
  cp "$stage"/apps/windows/release/{*.deb,*.AppImage} release/
  exit 0
fi
python3 -m venv build/linux-venv
build/linux-venv/bin/pip install -r requirements.txt
app=apps/windows
ocr=$app/resources/bin/tesseract
mkdir -p "$ocr/lib" "$ocr/tessdata" "$app/build"
cp "$(command -v tesseract)" "$ocr/tesseract-native"
# Scope private libraries to the OCR child. Use the host glibc and loader.
ldd "$ocr/tesseract-native" | awk '/=> \// {print $3}' | while read -r lib; do
  case "$(basename "$lib")" in libc.so.*|libm.so.*|libpthread.so.*|libdl.so.*|librt.so.*|libresolv.so.*) continue;; esac
  cp -L "$lib" "$ocr/lib/"
done
cat > "$ocr/tesseract" <<'WRAPPER'
#!/bin/sh
dir=$(dirname "$0")
export LD_LIBRARY_PATH="$dir/lib"
exec "$dir/tesseract-native" "$@"
WRAPPER
chmod +x "$ocr/tesseract"
cp /usr/share/tesseract-ocr/*/tessdata/{eng,osd}.traineddata "$ocr/tessdata/"
convert "$app/public/recall-logo.png" -background white -gravity center -extent 1024x1024 -resize 512x512 "$app/build/icon.png"
build/linux-venv/bin/pyinstaller --noconfirm --onedir --name recall-server \
  --distpath "$app/resources/backend" --workpath build/linux-freeze --specpath build \
  --collect-submodules uvicorn --hidden-import sqlalchemy.dialects.sqlite \
  --collect-submodules backend --collect-submodules core backend_entry.py
cd "$app"
npm ci
npm run build
npx --no-install electron-builder --linux deb AppImage --x64 --publish never
