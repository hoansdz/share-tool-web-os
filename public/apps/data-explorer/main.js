// Data Explorer — minh họa LazyList, LazyTable, Grid, Collapsible và ContextMenu với callback trực tiếp
class DataExplorerApp extends Application {
  onBuild() {
    const activeTab = os.state.get("tab") || "list";
    const selected = os.state.get("selected") || "";

    const TOTAL = 240;
    const categories = ["Hệ thống", "Tài liệu", "Mạng", "Tiện ích"];
    const tones = ["info", "warn", "error"];

    const listItems = [];
    const tableRows = [];
    for (let i = 0; i < TOTAL; i++) {
      const cat = categories[i % categories.length];
      const tone = tones[i % 11 === 0 ? 2 : i % 5 === 0 ? 1 : 0];
      listItems.push(
        ListItem(
          "Bản ghi #" + (i + 1) + " · " + cat,
          "Mô tả chi tiết mục " + (i + 1) + " trong danh sách tải lười (lazy)",
          "ID-" + String(1000 + i),
          tone === "error" ? "Cảnh báo" : cat,
          tone,
          String(i + 1),
        ),
      );
      tableRows.push(Cells(["#" + (i + 1), cat, "ID-" + (1000 + i), tone === "error" ? "Cần chú ý" : "Ổn định"]));
    }

    const listView = ContextMenu(
      LazyList({
        items: listItems,
        pageSize: 25,
        height: 300,
        searchable: true,
        onSelect: (val) => os.state.set("selected", val),
      }),
      [
        MenuItem({ label: "Xem chi tiết mục", onSelect: (val) => os.state.set("selected", val) }),
        MenuItem({ label: "Đánh dấu mục này", onSelect: (val) => os.notify("Đã đánh dấu mục #" + val) }),
      ],
    );

    const tableView = LazyTable({
      caption: "Bảng dữ liệu mẫu (" + TOTAL + " dòng)",
      columns: ["STT", "Nhóm", "Mã", "Trạng thái"],
      rows: tableRows,
      pageSize: 25,
      height: 300,
      searchable: true,
    });

    return Column([
      Title("Data Explorer"),
      Grid(3, [
        Stat("Tổng bản ghi", String(TOTAL), "Tải từng phần 25 mục", "info"),
        Stat("Chế độ", activeTab === "list" ? "LazyList" : "LazyTable", "Lọc trực tiếp", "info"),
        Stat("Đang chọn", selected ? "#" + selected : "Chưa chọn", "Chuột trái hoặc chuột phải", "warn"),
      ]),
      Collapsible(
        "Hướng dẫn tương tác",
        [
          Muted("Cuộn xuống cuối danh sách để tự động tải thêm dữ liệu, hoặc gõ từ khóa vào ô tìm kiếm phía trên. Nhấp chuột phải vào bất kỳ dòng nào trong danh sách để mở menu ngữ cảnh."),
        ],
        1,
        "Thu gọn hoặc mở rộng khối này",
      ),
      Tabs({
        tabs: [Tab("tab_list", "Danh sách Lazy"), Tab("tab_table", "Bảng Lazy")],
        active: activeTab === "list" ? "tab_list" : "tab_table",
        content: activeTab === "list" ? listView : tableView,
        onSelect: (tabId) => os.state.set("tab", tabId === "tab_table" ? "table" : "list"),
      }),
    ]);
  }
}
