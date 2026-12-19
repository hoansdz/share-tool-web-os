// QuickJS Lab — sử dụng widget callback trực tiếp (không cần mã id)
class QuickJSLabApp extends Application {
  onBuild() {
    const count = Number(os_state_get("counter") || "0") || 0;
    let saved = "";
    try {
      saved = os_fs_read_text("quickjs-demo.txt");
    } catch {
      saved = "Chưa có tệp — bấm “Ghi tệp” để tạo.";
    }

    return Column([
      Title("QuickJS Lab"),
      Muted("QuickJS WASM · callback trực tiếp trên widget"),
      Row([
        Badge("engine quickjs", "info"),
        Badge("counter " + count, count > 0 ? "warn" : "info"),
      ]),
      Card("Bộ đếm", [
        Stat("Giá trị", String(count), "Lưu trong state của app"),
        Row([
          Button("+1", () => os_state_set("counter", String(count + 1))),
          Button("Đặt lại", "ghost", () => os_state_set("counter", "0")),
        ]),
      ]),
      Card("Tệp trong home", [
        Code(saved),
        Row([
          Button("Ghi tệp", () => {
            os_fs_write_text("quickjs-demo.txt", "counter=" + count + "\n" + new Date().toISOString());
            os_notify("Đã ghi quickjs-demo.txt", "info");
          }),
        ]),
      ]),
      Card("Mạng ảo", [
        Muted("os_net_fetch trả fixture; không có egress thật."),
        Row([
          Button("GET /status", "ghost", () => {
            os_state_set(
              "lastFetch",
              os_net_fetch(JSON.stringify({ method: "GET", url: "https://api.demo.local/status" })),
            );
          }),
        ]),
        Code(os_state_get("lastFetch") || "Chưa gọi mạng."),
      ]),
    ]);
  }
}
