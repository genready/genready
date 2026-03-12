#!/bin/bash
set -e

echo "Building frontend..."
npx vite build

echo "Building backend..."
node build-server.js

echo "Prerendering public pages..."
node scripts/prerender.cjs

echo "Build complete!"
