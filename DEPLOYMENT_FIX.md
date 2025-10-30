# Fix for Vite CVE-2025-30208 Deployment Block

## Problem
Your deployment is being blocked by Replit's security scanner due to CVE-2025-30208, which detects Vite development server code in production deployments.

## Solution Implemented
I've made changes to ensure Vite is never loaded or bundled in production:

### 1. Runtime Changes
- **server/index.ts**: Modified to use dynamic imports, loading vite only in development mode
- **server/static.ts**: Created a new production-safe static file server (no Vite dependencies)
- The code now checks `NODE_ENV` and loads the appropriate module:
  - Development: `import("./vite")` for dev server
  - Production: `import("./static")` for static serving

### 2. Build Configuration
- **build-server.js**: Created a custom build script that excludes vite from the production bundle
- Uses esbuild's `external` option to mark `server/vite.ts` as external
- This prevents Vite code from being bundled into `dist/index.js`

### 3. Verification
The production bundle now:
- ✓ Does NOT include Vite module code
- ✓ Only contains a runtime check that never loads vite in production
- ✓ Uses the safe static file server for production deployments

## Required Action

**You need to update your build command to use the new build script:**

### Option 1: Update package.json (Recommended)
Change the `build` script in package.json from:
```json
"build": "vite build && esbuild server/index.ts --platform=node --packages=external --bundle --format=esm --outdir=dist"
```

To:
```json
"build": "vite build && node build-server.js"
```

### Option 2: Use the shell script
Alternatively, update the `.replit` file's deployment build command from:
```toml
build = ["npm", "run", "build"]
```

To:
```toml
build = ["bash", "build.sh"]
```

## Testing
To verify the fix works:

1. Build the project:
   ```bash
   npm run build  # (if you updated package.json)
   # OR
   bash build.sh  # (if using the shell script)
   ```

2. Check that vite is excluded from the bundle:
   ```bash
   grep -i "vite" dist/index.js
   ```
   
   You should only see 3 references (all within the development-only dynamic import block).

3. Test the production build:
   ```bash
   NODE_ENV=production node dist/index.js
   ```

## Why This Fixes the Issue
The security scanner was detecting Vite code in your production bundle. By marking the vite module as external in the build process, it's no longer included in the bundle. The only reference is a dynamic import that's guarded by a runtime check, so it never executes in production.

This satisfies Replit's security requirements while maintaining full development functionality.
