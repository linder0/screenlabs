#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."

swiftc -O \
  -framework ScreenCaptureKit \
  -framework AVFoundation \
  -framework CoreMedia \
  -framework CoreGraphics \
  -framework AppKit \
  -o sidecar/capture \
  sidecar/capture.swift

echo "sidecar built: sidecar/capture"
