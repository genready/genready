#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

const COLORS = {
  reset: '\x1b[0m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
};

console.log(`${COLORS.cyan}🔒 Installing Git Hooks${COLORS.reset}\n`);

const hooksDir = path.join(process.cwd(), '.git', 'hooks');
const preCommitSource = path.join(process.cwd(), 'scripts', 'pre-commit');
const preCommitDest = path.join(hooksDir, 'pre-commit');

if (!fs.existsSync(hooksDir)) {
  console.error(`${COLORS.yellow}⚠️  .git/hooks directory not found.${COLORS.reset}`);
  console.error('Make sure you are in a Git repository.\n');
  process.exit(1);
}

try {
  // Copy pre-commit hook
  fs.copyFileSync(preCommitSource, preCommitDest);
  
  // Make it executable (Unix-like systems)
  if (process.platform !== 'win32') {
    fs.chmodSync(preCommitDest, '755');
  }
  
  console.log(`${COLORS.green}✓ Pre-commit hook installed successfully${COLORS.reset}`);
  console.log(`\nThe secret scanner will now run automatically before each commit.`);
  console.log(`\nTo test it manually, run: ${COLORS.cyan}npm run scan-secrets${COLORS.reset}\n`);
} catch (error) {
  console.error(`${COLORS.yellow}✗ Failed to install hooks:${COLORS.reset}`, error.message);
  process.exit(1);
}
