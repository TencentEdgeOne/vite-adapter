import type {
  ServerWrapperPreset,
  EsbuildConfig,
  HandlerMode,
} from "../types.js";

export type { ServerWrapperPreset, EsbuildConfig, HandlerMode };

export const WEB_HANDLER_EXPORTS = [
  "default",
  "default.fetch",
  "handler",
  "fetch",
  "app.fetch",
  "server.fetch",
] as const;

export const SSR_RENDER_EXPORTS = ["render", "ssr", "default"] as const;

const RESPONSE_PARSER_CODE = `
function __parseResponse(result) {
  if (result instanceof Response) return result;
  
  if (typeof result === 'string') {
    const isFullHtml = result.trim().toLowerCase().startsWith('<!doctype') || 
                       result.trim().toLowerCase().startsWith('<html');
    return new Response(result, {
      status: 200,
      headers: { 'Content-Type': isFullHtml ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8' }
    });
  }
  
  if (result === null || result === undefined) {
    return new Response('Not Found', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }
  
  return new Response(JSON.stringify(result), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8' }
  });
}`.trim();

function generateExportCheck(exportPath: string): string {
  if (exportPath === "default") {
    return `if (typeof defaultExport === 'function') return defaultExport;`;
  }
  if (exportPath === "default.fetch") {
    return `if (typeof defaultExport === 'object' && defaultExport !== null && typeof defaultExport.fetch === 'function') return defaultExport.fetch.bind(defaultExport);`;
  }
  if (exportPath.includes(".")) {
    const [obj, method] = exportPath.split(".");
    return `if (typeof serverExports.${obj} === 'object' && serverExports.${obj} !== null && typeof serverExports.${obj}.${method} === 'function') return serverExports.${obj}.${method}.bind(serverExports.${obj});`;
  }
  return `if (typeof serverExports.${exportPath} === 'function') return serverExports.${exportPath};`;
}

function generateHandlerDetection(exportPaths: string[]): string {
  const checks = exportPaths
    .map((p) => `  ${generateExportCheck(p)}`)
    .join("\n");
  const expectedList = exportPaths.join(", ");

  return `
const __getHandler = () => {
${checks}
  throw new Error('No handler found. Expected exports: ${expectedList}');
};
const __handler = __getHandler();`.trim();
}

function generateInvokeCode(mode: HandlerMode): string {
  if (mode === "web") {
    return `
async function __handleRequest(request) {
  const result = await __handler(request);
  return __parseResponse(result);
}`.trim();
  }

  if (mode === "ssr") {
    return `
async function __handleRequest(request) {
  const url = new URL(request.url);
  const fullUrl = url.pathname + url.search;
  const result = await __handler(fullUrl, request);
  return __parseResponse(result);
}`.trim();
  }

  return `
async function __handleRequest(request) {
  const url = new URL(request.url);
  const fullUrl = url.pathname + url.search;
  let result;
  
  try {
    result = await __handler(request);
    if (result === undefined) {
      result = await __handler(fullUrl, request);
    }
  } catch (e) {
    result = await __handler(fullUrl, request);
  }
  
  return __parseResponse(result);
}`.trim();
}

function normalizeExports(exports: string | string[] | undefined): string[] {
  if (!exports) return [];
  return Array.isArray(exports) ? exports : [exports];
}

export function resolvePreset(preset: ServerWrapperPreset): {
  imports: string;
  setup: string;
  invoke: string;
  esbuildConfig?: EsbuildConfig;
} {
  if (preset.setup && preset.invoke) {
    return {
      imports: preset.imports ?? "",
      setup: preset.setup.trim(),
      invoke: preset.invoke,
      esbuildConfig: preset.esbuildConfig,
    };
  }

  const exportPaths = normalizeExports(preset.exports);
  const mode = preset.mode ?? "auto";

  if (exportPaths.length === 0) {
    throw new Error(
      "ServerWrapperPreset must specify either 'exports' or 'setup'+'invoke'"
    );
  }

  const handlerDetection = generateHandlerDetection(exportPaths);
  const invokeCode = generateInvokeCode(mode);

  const generatedSetup = `
${RESPONSE_PARSER_CODE}

${handlerDetection}

${invokeCode}`.trim();

  return {
    imports: preset.imports ?? "",
    setup: generatedSetup,
    invoke: "__handleRequest(webRequest)",
    esbuildConfig: preset.esbuildConfig,
  };
}

export function createWebHandlerPreset(
  exportPaths: string[] = [...WEB_HANDLER_EXPORTS]
): ServerWrapperPreset {
  return { exports: exportPaths, mode: "web" };
}

export function createSSRRenderPreset(
  exportPaths: string[] = [...SSR_RENDER_EXPORTS]
): ServerWrapperPreset {
  return { exports: exportPaths, mode: "ssr" };
}

export function createAutoDetectPreset(): ServerWrapperPreset {
  return {
    exports: ["default", "default.fetch", "handler", "fetch", "render", "ssr"],
    mode: "auto",
  };
}

export const SERVER_WRAPPER_PRESETS = {
  autoDetect: createAutoDetectPreset(),
  webHandler: createWebHandlerPreset(),
  ssrRender: createSSRRenderPreset(),
} as const;

export type PresetName = keyof typeof SERVER_WRAPPER_PRESETS;

export interface ExtendedPresetsResult<
  TCustom extends Record<string, ServerWrapperPreset>,
> {
  presets: typeof SERVER_WRAPPER_PRESETS & TCustom;
  resolvePreset: (
    preset:
      | keyof (typeof SERVER_WRAPPER_PRESETS & TCustom)
      | ServerWrapperPreset
  ) => ServerWrapperPreset;
  getPresetNames: () => (keyof (typeof SERVER_WRAPPER_PRESETS & TCustom))[];
}

export function createServerWrapperPreset(
  config: ServerWrapperPreset
): ServerWrapperPreset {
  const hasDeclarative = config.exports !== undefined;
  const hasCustomCode = config.setup && config.invoke;

  if (!hasDeclarative && !hasCustomCode) {
    throw new Error(
      "ServerWrapperPreset must specify either 'exports' or 'setup'+'invoke'"
    );
  }

  return {
    exports: config.exports,
    mode: config.mode,
    imports: config.imports,
    setup: config.setup,
    invoke: config.invoke,
    esbuildConfig: config.esbuildConfig,
  };
}

export function extendServerWrapperPresets<
  TCustom extends Record<string, ServerWrapperPreset>,
>(customPresets: TCustom): ExtendedPresetsResult<TCustom> {
  const normalizedCustomPresets: Record<string, ServerWrapperPreset> = {};
  for (const [key, preset] of Object.entries(customPresets)) {
    normalizedCustomPresets[key] = createServerWrapperPreset(preset);
  }

  const extendedPresets = {
    ...SERVER_WRAPPER_PRESETS,
    ...normalizedCustomPresets,
  } as typeof SERVER_WRAPPER_PRESETS & TCustom;

  type ExtendedPresetName = keyof typeof extendedPresets;

  function resolvePresetByName(
    preset: ExtendedPresetName | ServerWrapperPreset
  ): ServerWrapperPreset {
    if (typeof preset === "string") {
      const resolved = extendedPresets[preset as keyof typeof extendedPresets];
      if (!resolved) {
        throw new Error(
          `Unknown preset: "${preset}". Available: ${Object.keys(extendedPresets).join(", ")}`
        );
      }
      return resolved;
    }
    return createServerWrapperPreset(preset as ServerWrapperPreset);
  }

  return {
    presets: extendedPresets,
    resolvePreset: resolvePresetByName,
    getPresetNames: () => Object.keys(extendedPresets) as ExtendedPresetName[],
  };
}
