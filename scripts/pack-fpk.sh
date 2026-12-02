#!/bin/bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
PACKAGE_DIR="${ROOT_DIR}/.fnos-build/package"
DIST_DIR="${ROOT_DIR}/dist"
SIGNING_ARGS=()
SUFFIX=""
if [[ "$#" -gt 1 || ( "$#" -eq 1 && "$1" != "--nosign" ) ]]; then
  echo "Usage: pack-fpk.sh [--nosign]" >&2
  exit 1
fi
if [[ "${1:-}" == "--nosign" ]]; then
  SIGNING_ARGS=(--nosign)
  SUFFIX="-dev"
else
  if [[ -z "${FNPACK_KEY_PATH:-}" || -z "${FNPACK_CERT_PATH:-}" ]]; then
    echo "Signed packaging requires FNPACK_KEY_PATH and FNPACK_CERT_PATH. Use npm run pack:fpk:dev for local testing." >&2
    exit 1
  fi
  if [[ ! -f "${FNPACK_KEY_PATH}" || ! -f "${FNPACK_CERT_PATH}" ]]; then
    echo "Signing key or certificate file is missing." >&2
    exit 1
  fi
  KEY_PATH="$(node -p 'require("node:path").resolve(process.argv[1])' "${FNPACK_KEY_PATH}")"
  CERT_PATH="$(node -p 'require("node:path").resolve(process.argv[1])' "${FNPACK_CERT_PATH}")"
  SIGNING_ARGS=(--key "${KEY_PATH}" --cert "${CERT_PATH}")
fi

FNPACK_BIN="${ROOT_DIR}/tools/fnpack"
if [[ ! -x "${FNPACK_BIN}" ]]; then
  echo "fnpack is missing; run npm run download:fnpack." >&2
  exit 1
fi
APP_NAME="$(node -p 'require(process.argv[1]).name' "${ROOT_DIR}/package.json")"
APP_VERSION="$(node -p 'require(process.argv[1]).version' "${ROOT_DIR}/package.json")"
SOURCE_FPK="${DIST_DIR}/${APP_NAME}.fpk"
OUTPUT_FPK="${DIST_DIR}/${APP_NAME}-${APP_VERSION}${SUFFIX}.fpk"
mkdir -p "${DIST_DIR}"
node -e 'require("node:fs").rmSync(process.argv[1], { force: true })' "${SOURCE_FPK}"
(
  cd "${DIST_DIR}"
  "${FNPACK_BIN}" build --directory "${PACKAGE_DIR}" "${SIGNING_ARGS[@]}"
)
if [[ ! -f "${SOURCE_FPK}" ]]; then
  echo "fnpack did not generate the expected FPK." >&2
  exit 1
fi
mv "${SOURCE_FPK}" "${OUTPUT_FPK}"
node -e '
const fs = require("node:fs"), crypto = require("node:crypto"), path = require("node:path");
const file = process.argv[1];
const hash = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
fs.writeFileSync(`${file}.sha256`, `${hash}  ${path.basename(file)}\n`);
' "${OUTPUT_FPK}"
echo "Generated: ${OUTPUT_FPK}"
