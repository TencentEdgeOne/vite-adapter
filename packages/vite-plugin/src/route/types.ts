/**
 * Route Types - Type definitions for route parsing
 */

import type { RouteInfo } from "../types.js";

export interface RouteNode {
  id: string;
  path?: string;
  index?: boolean;
  parentId?: string;
  children?: RouteNode[];
  hasLoader?: boolean;
  hasAction?: boolean;
  hasClientLoader?: boolean;
  hasClientAction?: boolean;
  [key: string]: unknown;
}

export interface InternalRouteInfo extends RouteInfo {
  id?: string;
  fullPath?: string;
  filePath?: string;
}

export interface RouteParserConfig {
  paramPattern?: RegExp;
  paramReplacement?: string;
  indexFiles?: string[];
  layoutFiles?: string[];
  extensions?: string[];
}

export interface RouteTreeParserOptions {
  pathPattern?: RegExp;
  fullPathPattern?: RegExp;
}

export interface ServerBuildRouteSource {
  type: "serverBuild";
  serverEntry: string;
  routesProperty?: string;
  transform?: (routes: Record<string, RouteNode>) => RouteInfo[];
}

export interface RouteTreeFileSource {
  type: "routeTree";
  paths: string[];
  parserOptions?: RouteTreeParserOptions;
}

export interface DirectoryScanSource {
  type: "directory";
  paths: string[];
  config?: RouteParserConfig;
}

export type RouteSource = ServerBuildRouteSource | RouteTreeFileSource | DirectoryScanSource;

export interface FlattenRouteTreeOptions {
  parentPath?: string;
  isSSR?: boolean;
  isSpaMode?: boolean;
  skipRootId?: string;
  onRouteProcessed?: (route: RouteNode, routePath: string, isStatic: boolean) => RouteInfo[];
  isStaticRoute?: (route: RouteNode, isSSR: boolean, isSpaMode: boolean) => boolean;
}
