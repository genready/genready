#!/bin/bash
set -e

echo "Building frontend..."
npx vite build

echo "Building backend..."
node build-server.js

echo "Build complete!"
