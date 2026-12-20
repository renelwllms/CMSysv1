#!/usr/bin/env bash
set -euo pipefail
umask 077

cd "$(dirname "$0")"
root=$PWD
: "${ANDROID_SDK_ROOT:?Set ANDROID_SDK_ROOT to your Android SDK directory}"
: "${BREWPOINT_ANDROID_KEYSTORE:?Set BREWPOINT_ANDROID_KEYSTORE to the release keystore path}"
: "${BREWPOINT_ANDROID_PASSWORD_FILE:?Set BREWPOINT_ANDROID_PASSWORD_FILE to the keystore password file}"

tools="$ANDROID_SDK_ROOT/build-tools/36.0.0"
platform="$ANDROID_SDK_ROOT/platforms/android-36/android.jar"
java=${JAVA_HOME:+$JAVA_HOME/bin/}java
javac=${JAVA_HOME:+$JAVA_HOME/bin/}javac
work=${BREWPOINT_ANDROID_WORK_DIR:-"$root/work"}
version_code=${BREWPOINT_ANDROID_VERSION_CODE:-1}
version_name=${BREWPOINT_ANDROID_VERSION_NAME:-1.0.0}
release="$root/release/BrewPoint-v$version_name.apk"
[[ "$version_code" =~ ^[1-9][0-9]*$ && "$version_name" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
mkdir -p "$work"/{libs,classes,dex,res/mipmap-nodpi} "$root/release"
cp ../frontend/public/icons/icon-512.png "$work/res/mipmap-nodpi/ic_launcher.png"
cp ../frontend/public/icons/maskable-512.png "$work/res/mipmap-nodpi/ic_launcher_foreground.png"
cp -r res/. "$work/res/"

python3 - "$work/libs" <<'PY'
from io import BytesIO
from pathlib import Path
from urllib.request import urlopen
from zipfile import ZipFile
import sys

repositories = {
    'google': 'https://dl.google.com/dl/android/maven2/',
    'central': 'https://repo.maven.apache.org/maven2/',
}
output = Path(sys.argv[1])
for line in Path('dependencies.txt').read_text().splitlines():
    if not line.strip() or line.startswith('#'):
        continue
    repo, group, artifact, version, extension = line.split()
    target = output / f'{group}.{artifact}-{version}.jar'
    if target.is_file():
        continue
    url = f'{repositories[repo]}{group.replace(".", "/")}/{artifact}/{version}/{artifact}-{version}.{extension}'
    with urlopen(url, timeout=40) as response:
        data = response.read()
    if extension == 'aar':
        with ZipFile(BytesIO(data)) as aar:
            data = aar.read('classes.jar')
    temporary = target.with_suffix('.tmp')
    temporary.write_bytes(data)
    temporary.replace(target)
PY

libs=("$work"/libs/*.jar)
classpath=$(IFS=:; printf '%s' "${libs[*]}")
sources=(src/nz/co/edgepoint/brewpoint/*.java)
if [[ -n "${BREWPOINT_ANDROID_ECJ:-}" ]]; then
  "$java" -Xmx192m -jar "$BREWPOINT_ANDROID_ECJ" -source 8 -target 8 \
    -bootclasspath "$platform" -classpath "$classpath" -d "$work/classes" "${sources[@]}"
else
  "$javac" -source 8 -target 8 -bootclasspath "$platform" -classpath "$classpath" \
    -d "$work/classes" "${sources[@]}"
fi

"$tools/aapt2" compile --dir "$work/res" -o "$work/resources.zip"
"$tools/aapt2" link -I "$platform" --manifest AndroidManifest.xml --min-sdk-version 23 \
  --target-sdk-version 36 --version-code "$version_code" --version-name "$version_name" \
  -o "$work/resources.apk" "$work/resources.zip"
mapfile -d '' classes < <(find "$work/classes" -name '*.class' -print0)
"$java" -Xmx256m -cp "$tools/lib/d8.jar" com.android.tools.r8.D8 --lib "$platform" \
  --min-api 23 --output "$work/dex" "${classes[@]}" "${libs[@]}"
cp "$work/resources.apk" "$work/unsigned.apk"
python3 - "$work" <<'PY'
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile
import sys

work = Path(sys.argv[1])
with ZipFile(work / 'unsigned.apk', 'a', ZIP_DEFLATED) as apk:
    for dex in sorted((work / 'dex').glob('classes*.dex')):
        apk.write(dex, dex.name)
PY
"$tools/zipalign" -f 4 "$work/unsigned.apk" "$work/aligned.apk"
"$java" -Xmx192m -jar "$tools/lib/apksigner.jar" sign \
  --ks "$BREWPOINT_ANDROID_KEYSTORE" --ks-key-alias brewpoint \
  --ks-pass "file:$BREWPOINT_ANDROID_PASSWORD_FILE" \
  --v4-signing-enabled false --out "$release" "$work/aligned.apk"
"$tools/zipalign" -c 4 "$release"
"$java" -Xmx192m -jar "$tools/lib/apksigner.jar" verify --verbose --print-certs "$release"
chmod 644 "$release"
