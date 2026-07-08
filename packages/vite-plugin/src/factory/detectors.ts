/**
 * Framework Detectors - Utilities for detecting frameworks
 */

import path from "path";
import type { BuildContext } from "../types.js";
import { pathExists, readFile, detectConfigFile, detectBuildDir } from "../utils.js";

/** Combine multiple detector functions (returns true if any matches) */
export function combineDetectors(
  ...detectors: ((context: BuildContext) => Promise<boolean> | boolean)[]
) {
  return async (context: BuildContext): Promise<boolean> => {
    for (const detector of detectors) {
      if (await detector(context)) return true;
    }
    return false;
  };
}

/** Create detector based on config files */
export function createConfigDetector(configFiles: string[]) {
  return async (context: BuildContext): Promise<boolean> => {
    return (await detectConfigFile(context.projectRoot, configFiles)) !== null;
  };
}

/** Create detector based on build directories */
export function createBuildDirDetector(buildDirs: string[]) {
  return async (context: BuildContext): Promise<boolean> => {
    return (await detectBuildDir(context.projectRoot, buildDirs)) !== null;
  };
}

/** Create detector based on package.json dependencies */
export function createDependencyDetector(dependencies: string[]) {
  return async (context: BuildContext): Promise<boolean> => {
    const packageJsonPath = path.join(context.projectRoot, "package.json");
    if (!(await pathExists(packageJsonPath))) return false;

    try {
      const content = await readFile(packageJsonPath);
      const packageJson = JSON.parse(content);
      const deps = { ...packageJson.dependencies, ...packageJson.devDependencies };
      return dependencies.some((dep) => dep in deps);
    } catch (error) {
      context.logger?.verbose?.(`Failed to parse package.json: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  };
}
