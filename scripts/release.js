#!/usr/bin/env node

/**
 * Release & Update script for EdgeOne Vite Adapters
 * 
 * Commands:
 *   node scripts/release.js update              # Sync core version to adapters (no publish)
 *   node scripts/release.js                     # Release all (patch version)
 *   node scripts/release.js --core              # Release core only
 *   node scripts/release.js --adapters          # Release adapters only
 *   node scripts/release.js --minor             # Minor version bump
 *   node scripts/release.js --major             # Major version bump
 *   node scripts/release.js --dry-run           # Preview without publishing
 */

import { readFileSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = join(__dirname, '..');

// Package configurations
const packages = {
  core: {
    name: '@edgeone/vite-core',
    dir: 'vite-plugin'
  },
  adapters: [
    { name: '@edgeone/vite', dir: 'vite-adapter' },
    { name: '@edgeone/react-router', dir: 'vite-adapter-react-router' },
    { name: '@edgeone/tanstack-start', dir: 'vite-adapter-tanstack-start' }
  ]
};

// Parse command line arguments
const args = process.argv.slice(2);
const command = args[0];
const options = {
  updateOnly: command === 'update',
  coreOnly: args.includes('--core'),
  adaptersOnly: args.includes('--adapters'),
  bump: args.includes('--major') ? 'major' : args.includes('--minor') ? 'minor' : 'patch',
  dryRun: args.includes('--dry-run')
};

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf-8'));
}

function writeJson(filePath, data) {
  writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n', 'utf-8');
}

function exec(cmd, opts = {}) {
  console.log(`  $ ${cmd}`);
  if (!opts.dryRun) {
    return execSync(cmd, { stdio: 'inherit', cwd: rootDir, ...opts });
  }
}

function bumpVersion(version, type) {
  const [major, minor, patch] = version.split('.').map(Number);
  switch (type) {
    case 'major': return `${major + 1}.0.0`;
    case 'minor': return `${major}.${minor + 1}.0`;
    default: return `${major}.${minor}.${patch + 1}`;
  }
}

function getPackagePath(dir) {
  return join(rootDir, 'packages', dir, 'package.json');
}

function updatePackageVersion(dir, newVersion) {
  const pkgPath = getPackagePath(dir);
  const pkg = readJson(pkgPath);
  const oldVersion = pkg.version;
  pkg.version = newVersion;
  writeJson(pkgPath, pkg);
  return { name: pkg.name, oldVersion, newVersion };
}

function updateCoreDependency(dir, coreVersion) {
  const pkgPath = getPackagePath(dir);
  const pkg = readJson(pkgPath);
  const oldVersion = pkg.dependencies?.['@edgeone/vite-core'];
  if (oldVersion) {
    const newVersion = `^${coreVersion}`;
    pkg.dependencies['@edgeone/vite-core'] = newVersion;
    writeJson(pkgPath, pkg);
    return { name: pkg.name, oldVersion, newVersion };
  }
  return null;
}

/**
 * Update command: sync core version to all adapters without publishing
 */
function updateCoreVersions() {
  console.log('\n========================================');
  console.log('  Update Core Dependency Versions');
  console.log('========================================\n');

  const corePkg = readJson(getPackagePath(packages.core.dir));
  const coreVersion = corePkg.version;
  const versionRange = `^${coreVersion}`;

  console.log(`@edgeone/vite-core version: ${coreVersion}`);
  console.log(`Updating dependency range: ${versionRange}\n`);

  let updatedCount = 0;

  for (const adapter of packages.adapters) {
    const pkgPath = getPackagePath(adapter.dir);
    const pkg = readJson(pkgPath);
    const currentVersion = pkg.dependencies?.['@edgeone/vite-core'];

    if (!currentVersion) {
      console.log(`[skip] ${pkg.name}: no @edgeone/vite-core dependency`);
      continue;
    }

    if (currentVersion === versionRange) {
      console.log(`[ok] ${pkg.name}: already up-to-date (${versionRange})`);
      continue;
    }

    pkg.dependencies['@edgeone/vite-core'] = versionRange;
    writeJson(pkgPath, pkg);
    console.log(`[updated] ${pkg.name}: ${currentVersion} -> ${versionRange}`);
    updatedCount++;
  }

  console.log(`\nDone! Updated ${updatedCount} package(s)`);

  if (updatedCount > 0) {
    console.log('\nNext steps:');
    console.log('   1. Run pnpm install to update lock file');
    console.log('   2. Commit changes');
    console.log('   3. Publish updated adapters: pnpm run release');
  }
}

/**
 * Release command: bump versions, build, and publish
 */
async function release() {
  console.log('\n========================================');
  console.log('  EdgeOne Vite Adapters Release Script');
  console.log('========================================\n');

  if (options.dryRun) {
    console.log('[DRY RUN MODE - No actual changes will be made]\n');
  }

  const releaseCore = !options.adaptersOnly;
  const releaseAdapters = !options.coreOnly;

  // Step 1: Bump core version
  let coreVersion;
  if (releaseCore) {
    console.log('Step 1: Bumping core version...');
    const corePkg = readJson(getPackagePath(packages.core.dir));
    coreVersion = bumpVersion(corePkg.version, options.bump);
    
    if (!options.dryRun) {
      const result = updatePackageVersion(packages.core.dir, coreVersion);
      console.log(`  ${result.name}: ${result.oldVersion} -> ${result.newVersion}`);
    } else {
      console.log(`  ${packages.core.name}: ${corePkg.version} -> ${coreVersion} (preview)`);
    }
  } else {
    const corePkg = readJson(getPackagePath(packages.core.dir));
    coreVersion = corePkg.version;
    console.log(`Step 1: Using existing core version: ${coreVersion}`);
  }

  // Step 2: Update adapters' core dependency & bump versions
  if (releaseAdapters) {
    console.log('\nStep 2: Updating adapter packages...');
    for (const adapter of packages.adapters) {
      const adapterPkg = readJson(getPackagePath(adapter.dir));
      const newVersion = bumpVersion(adapterPkg.version, options.bump);
      
      if (!options.dryRun) {
        updateCoreDependency(adapter.dir, coreVersion);
        const result = updatePackageVersion(adapter.dir, newVersion);
        console.log(`  ${result.name}: ${result.oldVersion} -> ${result.newVersion} (core: ^${coreVersion})`);
      } else {
        console.log(`  ${adapter.name}: ${adapterPkg.version} -> ${newVersion} (core: ^${coreVersion}) (preview)`);
      }
    }
  }

  // Step 3: Build
  console.log('\nStep 3: Building packages...');
  exec('pnpm run build', { dryRun: options.dryRun });

  // Step 4: Publish
  console.log('\nStep 4: Publishing to npm...');
  
  if (releaseCore) {
    console.log(`\nPublishing ${packages.core.name}...`);
    exec(`pnpm --filter ${packages.core.name} publish`, { dryRun: options.dryRun });
  }

  if (releaseAdapters) {
    for (const adapter of packages.adapters) {
      console.log(`\nPublishing ${adapter.name}...`);
      exec(`pnpm --filter ${adapter.name} publish`, { dryRun: options.dryRun });
    }
  }

  console.log('\n========================================');
  console.log('  Release completed successfully!');
  console.log('========================================\n');
}

// Main entry
if (options.updateOnly) {
  updateCoreVersions();
} else {
  release().catch(err => {
    console.error('\nRelease failed:', err.message);
    process.exit(1);
  });
}
