import { HOME, joinPath } from "@/lib/path";
import { CLI_AUTOLANG, CLI_QUICKJS, buildTerminalAutolangApp } from "./examples";
import { saveCustomApp } from "@/apps/custom-apps";
import { listBuiltInApps } from "@/apps/registry";
import { osFs } from "@/lib/os-fs";
import { openApp, openFileWithApp, switchActiveUser } from "@/runtime/shell/app-host-manager";
import { useAuthStore } from "@/store/auth-store";
import { useOpenWithStore } from "@/store/open-with-store";
import { useShellStore } from "@/store/shell-store";
import type { CommandContext } from "./commands";

export function createTerminalCommandContext(options: {
  cwd: string;
  history?: readonly string[];
  onOpenFile?(path: string): void;
}): CommandContext {
  const auth = useAuthStore.getState();
  const shellApps = useShellStore.getState().apps;
  const builtIn = listBuiltInApps();
  const seen = new Set(builtIn.map((item) => item.id));
  const mergedApps = [
    ...builtIn.map((app) => ({ id: app.id, label: shellApps[app.id]?.name ?? app.label, kind: app.kind })),
    ...Object.values(shellApps)
      .filter((manifest) => !seen.has(manifest.id))
      .map((manifest) => ({ id: manifest.id, label: manifest.name, kind: "sandbox" })),
  ];

  return {
    fs: osFs,
    cwd: options.cwd,
    user: auth.user.id,
    host: "webos",
    openEditor: (path) => {
      if (options.onOpenFile) {
        options.onOpenFile(path);
        return;
      }
      useOpenWithStore.getState().requestEditor(path);
      void openApp("editor");
    },
    launch: (appId, filePath) =>
      filePath ? void openFileWithApp(filePath, appId) : void openApp(appId, { newWindow: true }),
    listApps: () => mergedApps,
    commands: Object.values(shellApps).flatMap((app) =>
      app.terminal?.commands.map((name) => ({ appId: app.id, name })) ?? []),
    createApp: async (slug, engine = "quickjs", cli = false) => {
      const clean = slug.toLowerCase().replace(/[^a-z0-9-]/g, "-");
      if (!auth.can("fs.write") || !auth.can("apps.install")) throw new Error("Không có quyền tạo ứng dụng.");
      if (shellApps[clean] || await osFs.exists(joinPath(joinPath(HOME, "Apps"), clean))) {
        throw new Error("Ứng dụng đã tồn tại. Hãy chọn tên khác.");
      }
      const isAutolang = engine === "autolang";
      const source = isAutolang
        ? buildTerminalAutolangApp(clean)
        : `class App extends Application {\n  onCreate() { if (!os.state.get("count")) os.state.set("count", "0"); }\n  onBuild() {\n    const count = Number(os.state.get("count") || 0) || 0;\n    return Column([\n      Title("${clean}"),\n      Stat("Đếm", String(count), "Lưu trong AppData"),\n      Button("+1", () => os.state.set("count", String(count + 1))),\n    ]);\n  }\n}\n`;
      await saveCustomApp(
        {
          id: clean,
          supportsMobile: true,
          ...(cli ? { mode: "cli", terminal: { commands: [clean] } } : {}),
          name: clean,
          version: "1.0.0",
          author: { name: auth.user.name },
          engine: isAutolang ? "autolang" : "quickjs",
          entry: isAutolang ? "main.atl" : "main.js",
          description: "Ứng dụng tạo từ Terminal",
          multiInstance: true,
          permissions: cli ? { ui: false, notifications: false } : { ui: true, notifications: true, fs: { read: true, write: true, paths: ["**"] } },
          limits: { maxMemoryBytes: 16_777_216, maxOpcodeCount: 1_000_000, timeoutMs: 3_000 },
          ui: { width: 520, height: 460, minWidth: 320, minHeight: 260 },
        },
        cli ? (isAutolang ? CLI_AUTOLANG : CLI_QUICKJS) : source,
      );
    },
    switchUser: async (userId) => {
      const exists = auth.users.some((item) => item.id === userId);
      if (!exists) throw new Error(`Không tìm thấy user '${userId}'`);
      await switchActiveUser(userId);
    },
    syncCloud: async () => osFs.syncWithSupabaseUsers(),
    history: options.history,
  };
}
