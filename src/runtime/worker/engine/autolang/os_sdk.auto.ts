/**
 * Autolang-facing `os_sdk`.
 *
 * The `@native` declarations and the JS methods are generated from the
 * TypeScript specs in `src/runtime/api` (capability API + UI builders). This
 * module contains no capability logic and no Autolang implementation: the
 * `.atl` language is only the app-authoring syntax layer on top of the JS API.
 */
export { createOsSdkMethods, OS_SDK_SOURCE, OS_SDK_SPECS } from "../../../api/os-sdk";
