/**
 * Vite Config Parser - Unified interface for parsing Vite configuration
 */

import path from "path";
import type { ResolvedConfig } from "vite";
import type { Logger } from "./types.js";
import { pathExists, listFiles } from "./utils.js";

export interface ViteConfigInfo {
  root: string;
  base: string;
  mode: string;
  outDir: string;
  assetsDir: string;
  absoluteOutDir: string;
  absoluteAssetsDir: string;
  isSSR: boolean;
  ssrEntry: string | null;
  serverDir: string | null;
  serverEntryPath: string | null;
  hasManifest: boolean;
  hasSSRManifest: boolean;
  entryFileNames: string | null;
  assetFileNames: string | null;
  chunkFileNames: string | null;
}

export interface ViteConfigParserOptions {
  logger?: Logger;
  serverEntryCandidates?: string[];
}

const DEFAULT_SERVER_ENTRY_CANDIDATES = [
  "index.js", "index.mjs", "entry-server.js", "entry-server.mjs", "server.js", "server.mjs",
];

/** Subset of Rollup/Rolldown input options read by the parser */
interface BundlerOptions {
  input?: string | string[] | Record<string, string>;
  output?: BundlerOutputOptions | BundlerOutputOptions[];
}

interface BundlerOutputOptions {
  dir?: string;
  entryFileNames?: unknown;
  assetFileNames?: unknown;
  chunkFileNames?: unknown;
}

export class ViteConfigParser {
  private config: ResolvedConfig;
  private projectRoot: string;
  private logger?: Logger;
  private serverEntryCandidates: string[];

  constructor(config: ResolvedConfig, projectRoot: string, options: ViteConfigParserOptions = {}) {
    this.config = config;
    this.projectRoot = projectRoot;
    this.logger = options.logger;
    this.serverEntryCandidates = options.serverEntryCandidates || DEFAULT_SERVER_ENTRY_CANDIDATES;
  }

  async parse(): Promise<ViteConfigInfo> {
    const outDir = this.getOutputDir();
    const assetsDir = this.getAssetsDir();
    const absoluteOutDir = this.getAbsoluteOutputDir();
    const serverDir = this.getServerDir();

    return {
      root: this.config.root,
      base: this.getBase(),
      mode: this.config.mode,
      outDir,
      assetsDir,
      absoluteOutDir,
      absoluteAssetsDir: path.join(absoluteOutDir, assetsDir),
      isSSR: this.isSSRBuild(),
      ssrEntry: this.getSSREntry(),
      serverDir,
      serverEntryPath: serverDir ? await this.findServerEntry(serverDir) : null,
      hasManifest: this.hasManifest(),
      hasSSRManifest: this.hasSSRManifest(),
      entryFileNames: this.getEntryFileNames(),
      assetFileNames: this.getAssetFileNames(),
      chunkFileNames: this.getChunkFileNames(),
    };
  }

  getBase(): string {
    return this.config.base || "/";
  }

  getOutputDir(): string {
    const buildConfig = this.config.build;
    const rollupOutput = this.getBundlerOptions()?.output;

    if (rollupOutput) {
      const outputDir = Array.isArray(rollupOutput) ? rollupOutput[0]?.dir : rollupOutput.dir;
      if (outputDir) {
        this.logger?.verbose(`Output dir from bundler output.dir: ${outputDir}`);
        return outputDir;
      }
    }

    const outDir = buildConfig.outDir || "dist";
    this.logger?.verbose(`Output dir from build.outDir: ${outDir}`);
    return outDir;
  }

  /**
   * Bundler options of the build: `build.rolldownOptions` on Vite 8+
   * (Rolldown), `build.rollupOptions` on earlier versions.
   */
  private getBundlerOptions(): BundlerOptions | undefined {
    const build = this.config.build as typeof this.config.build & {
      rolldownOptions?: BundlerOptions;
    };
    return build.rolldownOptions ?? (build.rollupOptions as BundlerOptions | undefined);
  }

  getAbsoluteOutputDir(): string {
    const outDir = this.getOutputDir();
    return path.isAbsolute(outDir) ? outDir : path.join(this.projectRoot, outDir);
  }

  getAssetsDir(): string {
    return this.config.build.assetsDir || "assets";
  }

  isSSRBuild(): boolean {
    const ssr = this.config.build.ssr;
    return ssr !== false && ssr !== undefined;
  }

  getSSREntry(): string | null {
    const ssr = this.config.build.ssr;
    if (typeof ssr === "string") {
      this.logger?.verbose(`SSR entry from build.ssr: ${ssr}`);
      return ssr;
    }
    return null;
  }

  getServerDir(): string | null {
    return this.isSSRBuild() ? this.getAbsoluteOutputDir() : null;
  }

  hasManifest(): boolean {
    return this.config.build.manifest === true;
  }

  hasSSRManifest(): boolean {
    return this.config.build.ssrManifest === true;
  }

  getEntryFileNames(): string | null {
    const output = this.getRollupOutput();
    const pattern = output?.entryFileNames;
    if (typeof pattern === "function") {
      this.logger?.verbose("entryFileNames is a function, cannot be statically evaluated");
      return null;
    }
    return typeof pattern === "string" ? pattern : "[name].js";
  }

  getAssetFileNames(): string | null {
    const output = this.getRollupOutput();
    const pattern = output?.assetFileNames;
    if (typeof pattern === "function") {
      this.logger?.verbose("assetFileNames is a function, cannot be statically evaluated");
      return null;
    }
    return typeof pattern === "string" ? pattern : "assets/[name]-[hash][extname]";
  }

  getChunkFileNames(): string | null {
    const output = this.getRollupOutput();
    const pattern = output?.chunkFileNames;
    if (typeof pattern === "function") {
      this.logger?.verbose("chunkFileNames is a function, cannot be statically evaluated");
      return null;
    }
    return typeof pattern === "string" ? pattern : "assets/[name]-[hash].js";
  }

  private getRollupOutput(): Record<string, unknown> | undefined {
    const output = this.getBundlerOptions()?.output;
    return Array.isArray(output) ? output[0] as Record<string, unknown> : output as Record<string, unknown> | undefined;
  }

  async findServerEntry(serverDir: string): Promise<string | null> {
    const derivedEntry = await this.deriveServerEntryFromConfig(serverDir);
    return derivedEntry || this.searchServerEntryCandidates(serverDir);
  }

  private async deriveServerEntryFromConfig(serverDir: string): Promise<string | null> {
    const inputName = this.extractInputName();
    if (!inputName) {
      this.logger?.verbose("No input name found in Vite config");
      return null;
    }

    this.logger?.verbose(`Extracted input name: ${inputName}`);

    const entryPattern = this.getEntryFileNames();
    if (!entryPattern) return null;

    let outputFileName = entryPattern.replace(/\[name\]/g, inputName);

    if (outputFileName.includes("[hash]")) {
      this.logger?.verbose(`Entry pattern contains [hash], searching for matching file`);
      return this.findFileByPattern(serverDir, outputFileName);
    }

    const fullPath = path.join(serverDir, outputFileName);
    if (await pathExists(fullPath)) {
      this.logger?.verbose(`Found server entry from config: ${fullPath}`);
      return fullPath;
    }

    this.logger?.verbose(`Server entry not found at expected path: ${fullPath}`);
    return null;
  }

  private extractInputName(): string | null {
    const buildConfig = this.config.build;

    if (typeof buildConfig.ssr === "string") {
      const name = path.basename(buildConfig.ssr, path.extname(buildConfig.ssr));
      this.logger?.verbose(`Input name from build.ssr: ${name}`);
      return name;
    }

    const input = this.getBundlerOptions()?.input;
    if (!input) return null;

    if (typeof input === "string") return path.basename(input, path.extname(input));
    if (Array.isArray(input) && input.length > 0) return path.basename(input[0], path.extname(input[0]));
    if (typeof input === "object" && input !== null) {
      const keys = Object.keys(input);
      return keys.length > 0 ? keys[0] : null;
    }

    return null;
  }

  private async searchServerEntryCandidates(serverDir: string): Promise<string | null> {
    for (const candidate of this.serverEntryCandidates) {
      const entryPath = path.join(serverDir, candidate);
      if (await pathExists(entryPath)) {
        this.logger?.verbose(`Found server entry candidate: ${entryPath}`);
        return entryPath;
      }
    }

    const subdirs = await listFiles(serverDir, this.logger);
    for (const subdir of subdirs) {
      const subdirPath = path.join(serverDir, subdir);
      const subContents = await listFiles(subdirPath, this.logger);
      if (subContents.length > 0 || (await pathExists(subdirPath))) {
        for (const candidate of this.serverEntryCandidates) {
          const entryPath = path.join(subdirPath, candidate);
          if (await pathExists(entryPath)) {
            this.logger?.verbose(`Found server entry in subdirectory: ${entryPath}`);
            return entryPath;
          }
        }
      }
    }

    return null;
  }

  private async findFileByPattern(baseDir: string, pattern: string): Promise<string | null> {
    const parts = pattern.split("/");
    const filePattern = parts.pop() || "";
    const subDir = parts.join("/");

    const searchDir = subDir ? path.join(baseDir, subDir) : baseDir;
    if (!(await pathExists(searchDir))) return null;

    const regexPattern = filePattern
      .replace(/\[name\]/g, "([^-]+)")
      .replace(/\[hash\]/g, "[a-zA-Z0-9]+")
      .replace(/\*/g, ".*")
      .replace(/\./g, "\\.");

    const regex = new RegExp(`^${regexPattern}$`);
    const files = await listFiles(searchDir, this.logger);

    for (const file of files) {
      if (regex.test(file)) {
        const fullPath = path.join(searchDir, file);
        this.logger?.verbose(`Found file matching pattern "${pattern}": ${fullPath}`);
        return fullPath;
      }
    }

    return null;
  }
}

export function createViteConfigParser(
  config: ResolvedConfig,
  projectRoot: string,
  options?: ViteConfigParserOptions
): ViteConfigParser {
  return new ViteConfigParser(config, projectRoot, options);
}

export async function parseViteConfig(
  config: ResolvedConfig,
  projectRoot: string,
  options?: ViteConfigParserOptions
): Promise<ViteConfigInfo> {
  return createViteConfigParser(config, projectRoot, options).parse();
}
