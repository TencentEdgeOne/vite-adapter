/**
 * EdgeOne adapter for TanStack Start (React/SolidJS)
 */

import type { Plugin } from "vite";
import path from "path";
import {
  createCoreAdapter,
  createFrameworkAdapter,
  createWebHandlerPreset,
  combineDetectors,
  createConfigDetector,
  createBuildDirDetector,
  createDependencyDetector,
  type BuildContext,
  type FrameworkAdapter,
  type TanStackStartAdapterOptions,
  type ServerWrapperPreset,
} from "@edgeone/vite-core";

export interface TanStackStartEdgeoneAdapterOptions
  extends TanStackStartAdapterOptions {}

const BUILD_OUTPUT_DIR = "dist";

const TANSTACK_START_PACKAGES = [
  "@tanstack/react-start",
  "@tanstack/solid-start",
  "@tanstack/start",
];

const TANSTACK_START_PRESET: ServerWrapperPreset = {
  ...createWebHandlerPreset(["default.fetch", "server.fetch"]),
  esbuildConfig: {
    absWorkingDir: (context) =>
      path.join(context.projectRoot, BUILD_OUTPUT_DIR, "server"),
  },
};

function createTanStackStartAdapter(
  _options: TanStackStartEdgeoneAdapterOptions
): FrameworkAdapter {
  const adapter = createFrameworkAdapter({
    name: "tanstack-start",
    configFiles: ["tsr.config.json"],
    buildDirs: {
      client: [`${BUILD_OUTPUT_DIR}/client`],
      server: [`${BUILD_OUTPUT_DIR}/server`],
    },
    serverEntryFiles: [
      "server.js",
      "server.mjs",
      "index.mjs",
      "index.js",
      "entry-server.js",
      "entry-server.mjs",
    ],
    serverWrapper: TANSTACK_START_PRESET,
    routeConfig: {
      sources: [
        {
          type: "routeTree",
          paths: [
            ".output/routeTree.gen.ts",
            "app/routeTree.gen.ts",
            "src/routeTree.gen.ts",
          ],
        },
        {
          type: "directory",
          paths: ["app/routes", "src/routes"],
          config: {
            paramPattern: /^\$/,
            paramReplacement: ":",
            layoutFiles: ["__root", "_root", "_layout", "__layout"],
          },
        },
      ],
      defaultRoutes: ["/", "/*"],
      ssrExtraRoutes: ["/_server/*"],
    },
  });

  const customDetect = combineDetectors(
    createDependencyDetector(TANSTACK_START_PACKAGES),
    createBuildDirDetector([BUILD_OUTPUT_DIR]),
    createConfigDetector(["tsr.config.json"])
  );

  return {
    ...adapter,

    async detect(context: BuildContext): Promise<boolean> {
      const result = await customDetect(context);
      if (result) {
        context.logger.verbose("Detected TanStack Start project");
      }
      return result;
    },
  };
}

export function edgeoneTanStackStartAdapter(
  options: TanStackStartEdgeoneAdapterOptions = {}
): Plugin {
  return createCoreAdapter({
    ...options,
    adapter: createTanStackStartAdapter(options),
    ssr: options.ssr ?? true,
    postBuildAssetSync: options.postBuildAssetSync ?? true,
  });
}

export default edgeoneTanStackStartAdapter;

export type {
  TanStackStartAdapterOptions,
  RouteInfo,
  OutputConfig,
  BuildContext,
  BuildArtifacts,
} from "@edgeone/vite-core";
