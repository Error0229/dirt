#!/usr/bin/env bash
# Gives a release APK the versionCode its version stands for, and builds it
# again from the Gradle project dx made.
#
#   android-version-code.sh <Gradle project> <version>
#
# dx 0.7 writes `versionCode = 1` for every version and has no setting for
# it. Android tells which of two builds of an app is the newer by this
# number alone, so each release's must be higher than the last's. It is made
# from the version: 0.1.1 is 101, 0.2.0 is 200, 1.4.12 is 10412. (0.1.0 went
# out as 1.) Only the package's manifest changes, so Gradle does little
# again.
#
# Prints the versionCode on standard output, and Gradle's words on standard
# error.
set -euo pipefail

if [ "$#" -ne 2 ]; then
  echo "usage: android-version-code.sh <Gradle project> <version>" >&2
  exit 2
fi
project=$1
version=$2

if ! [[ $version =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]?)\.(0|[1-9][0-9]?)$ ]]; then
  echo "::error::$version is not <major>.<minor>.<patch>, the last two under 100: it has no versionCode." >&2
  exit 1
fi
code=$((BASH_REMATCH[1] * 10000 + BASH_REMATCH[2] * 100 + BASH_REMATCH[3]))

script="$project/app/build.gradle.kts"
if [ "$(grep -cE '^ *versionCode = [0-9]+$' "$script")" != 1 ]; then
  echo "::error::$script does not set versionCode once, as dx 0.7 writes it." >&2
  exit 1
fi
sed -i -E "s/^( *versionCode = )[0-9]+$/\1$code/" "$script"

(cd "$project" && bash ./gradlew --console=plain assembleRelease) >&2
echo "$code"
