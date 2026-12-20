// QuickJS Lab — sử dụng API os.* và widget callback trực tiếp (không cần mã id)
class QuickJSLabApp extends Application {
  onBuild() {
    const count = Number(os.state.get("counter") || "0") || 0;
    let saved = "";
    try {
      saved = os.fs.readText("quickjs-demo.txt");
    } catch {
      saved = "Chưa có tệp — bấm “Ghi tệp” để tạo.";
    }

    return Column([
      Title("QuickJS Lab"),
      Muted("QuickJS WASM · os.* API & callback trực tiếp trên widget"),
      Row([
        Badge("engine quickjs", "info"),
        Badge("counter " + count, count > 0 ? "warn" : "info"),
      ]),
      Card("Bộ đếm", [
        Stat("Giá trị", String(count), "Lưu trong state của app"),
        Row([
          Button({ label: "+1", tone: "primary", onClick: () => os.state.set("counter", String(count + 1)) }),
          Button({ label: "Đặt lại", tone: "ghost", onClick: () => os.state.set("counter", "0") }),
        ]),
      ]),
      Card("Tệp trong home", [
        Code(saved),
        Row([
          Button({
            label: "Ghi tệp",
            tone: "primary",
            onClick: () => {
              os.fs.writeText("quickjs-demo.txt", "counter=" + count + "\n" + new Date().toISOString());
              os.notify("Đã ghi quickjs-demo.txt", "info");
            },
          }),
        ]),
      ]),
      Card("Mạng ảo", [
        Muted("os.net.fetch trả fixture; không có egress thật."),
        Row([
          Button({
            label: "GET /status",
            tone: "ghost",
            onClick: () => {
              os.state.set(
                "lastFetch",
                os.net.fetch(JSON.stringify({ method: "GET", url: "https://api.demo.local/status" })),
              );
            },
          }),
        ]),
        Code(os.state.get("lastFetch") || "Chưa gọi mạng."),
      ]),
    ]);
  }
}
