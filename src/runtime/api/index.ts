/**
 * App-facing API core. TypeScript is the source of truth; engines bind it.
 *
 * - `createOsApi(host)` — capability object for a JS runtime (QuickJS later).
 * - `uiApi` — pure UI schema builders.
 * - `createOsSdkMethods(host)` — JS side of every Autolang `@native`; the Autolang
 *   side lives in the modules under `worker/engine/autolang`.
 */
export { createOsApi, OS_CAPABILITY_SPECS, type OsApi } from "./os-api";
export { uiApi, COMPOSE_UI_SPECS, UI_SPECS, UI_SPECS_BASE } from "./ui-api";
export {
  OS_SDK_SPECS,
  createOsSdkMethods,
} from "./os-sdk";
export {
  asNumber,
  asString,
  asStringList,
  bindNativeSpecs,
  inspectSpecs,
  renderNativeDeclaration,
  renderNativeDeclarations,
  type NativeParam,
  type NativeSpec,
  type NativeType,
  type NativeValueType,
} from "./native-spec";
