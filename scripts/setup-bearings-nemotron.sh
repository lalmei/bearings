#!/usr/bin/env bash
set -euo pipefail
[[ "$(uname -sm)" == "Darwin arm64" ]] || { echo "Apple silicon macOS is required." >&2; exit 1; }
root=$(cd "$(dirname "$0")/.." && pwd)
package="$root/tools/bearings-diarizer"
profile="$HOME/Library/Application Support/com.terreaux.bearings"
revision=25a90f97f254428d4b30374b76af9c74fdee8327
base="https://huggingface.co/FluidInference/nemotron-3-diarization-coreml/resolve/$revision"
preset="monolithic/v2/Nemotron3Diarizer_fast128.mlmodelc"
umask 077
mkdir -p "$profile" "$root/frontend/src-tauri/binaries"
if [[ ! -f "$profile/nemotron-3/.revision-$revision" ]]; then
  if [[ -e "$profile/nemotron-3" ]]; then
    echo "Move the existing Bearings Nemotron model folder aside before changing its revision." >&2
    exit 1
  fi
  stage=$(mktemp -d "$profile/.nemotron-XXXXXX")
  trap 'rm -rf -- "$stage"' EXIT
  mkdir -p "$stage/$preset/analytics" "$stage/$preset/weights"
  for part in analytics/coremldata.bin coremldata.bin model.mil weights/weight.bin; do
    curl --disable -fsSL --retry 2 "$base/$preset/$part" -o "$stage/$preset/$part"
  done
  curl --disable -fsSL --retry 2 "$base/learnable_sil_emb.bin" -o "$stage/learnable_sil_emb.bin"
  (cd "$stage" && shasum -a 256 -c "$package/nemotron-model.sha256")
  : > "$stage/.revision-$revision"
  mv "$stage" "$profile/nemotron-3"
  trap - EXIT
fi
live_preset="monolithic/v2/Nemotron3Diarizer_fast32.mlmodelc"
live_model="$profile/nemotron-3/$live_preset"
if [[ ! -f "$live_model/.revision-$revision" ]]; then
  stage=$(mktemp -d "$profile/.nemotron-live-XXXXXX")
  trap 'rm -rf -- "$stage"' EXIT
  mkdir -p "$stage/analytics" "$stage/weights" "$(dirname "$live_model")"
  for part in analytics/coremldata.bin coremldata.bin model.mil weights/weight.bin; do
    curl --disable -fsSL --retry 2 "$base/$live_preset/$part" -o "$stage/$part"
  done
  (cd "$stage" && shasum -a 256 -c "$package/nemotron-live-model.sha256")
  : > "$stage/.revision-$revision"
  if [[ -d "$live_model" ]]; then
    (cd "$live_model" && shasum -a 256 -c "$package/nemotron-live-model.sha256")
    : > "$live_model/.revision-$revision"
    rm -rf -- "$stage"
  else
    mv "$stage" "$live_model"
  fi
  trap - EXIT
fi

# The CAM++ weights stay in the local profile, outside the application bundle.
voice="$profile/campplus-v2"
if [[ ! -d "$voice" ]]; then
  stage=$(mktemp -d "$profile/.campplus-XXXXXX")
  trap 'rm -rf -- "$stage"' EXIT
  voice_base=https://huggingface.co/FluidInference/campplus-coreml/resolve/f316edbc70d9023a94aaf8965538aba4330dc28e
  while read -r digest part; do
    mkdir -p "$stage/$(dirname "$part")"
    curl --disable -fsSL --retry 2 "$voice_base/$part" -o "$stage/$part"
  done < "$package/campplus-v2.sha256"
  (cd "$stage" && shasum -a 256 -c "$package/campplus-v2.sha256")
  mv "$stage" "$voice"
  trap - EXIT
else
  (cd "$voice" && shasum -a 256 -c "$package/campplus-v2.sha256")
fi

# SwiftPM may resolve this upstream binary even with the text-processing trait off.
# Seed a project-local cache with the exact checksum in FluidAudio's manifest.
cache="$root/target/nemotron-swift-cache"
url="https://github.com/FluidInference/text-processing-rs/releases/download/v0.3.4/NemoTextProcessing.xcframework.zip"
key=$(printf %s "$url" | LC_ALL=C tr -c '[A-Za-z0-9_]' '_')
digest=fdfebc5ce0938624435aa217d5425394f0b946cc0dd47bd01b66917e671be851
mkdir -p "$cache/artifacts"
artifact="$cache/artifacts/$key"
if ! printf '%s  %s\n' "$digest" "$artifact" | shasum -a 256 -c --status; then
  staged=$(mktemp "$cache/artifacts/.download.XXXXXX")
  trap 'rm -f -- "$staged"' EXIT
  curl --disable -fsSL --retry 2 "$url" -o "$staged"
  printf '%s  %s\n' "$digest" "$staged" | shasum -a 256 -c
  mv -f "$staged" "$artifact"
  trap - EXIT
fi
# All dependencies are public. Disable both SwiftPM credential stores and
# Git's credential/askpass fallbacks, only for these subprocesses.
build_anonymously() (
  unset GIT_CONFIG_PARAMETERS
  export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
  export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=credential.helper GIT_CONFIG_VALUE_0=
  export GIT_TERMINAL_PROMPT=0 GIT_ASKPASS=/usr/bin/false
  swift build -c release --package-path "$package" --cache-path "$cache" \
    "$@" --disable-keychain --disable-netrc
)
build_anonymously "$@"
bin=$(build_anonymously "$@" --show-bin-path)
install -m 755 "$bin/bearings-diarizer" "$root/frontend/src-tauri/binaries/bearings-diarizer-aarch64-apple-darwin"
