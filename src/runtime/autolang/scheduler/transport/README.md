# transport

native-bindings dùng host.scheduler nếu có. Thiếu bridge, binding trả giá trị rỗng. sse-client hỗ trợ luồng sự kiện.

http-transport báo mã HTTP khi máy chủ trả trang lỗi HTML và báo lỗi khi phản hồi thành công không phải JSON hợp lệ.

sse-client chỉ polling khi mất kết nối. Sự kiện `error` do máy chủ gửi vẫn được chuyển tới `onEvent` và không bật polling. Khi nối lại, sse-client gọi `onPollFallback` một lần để lấy phần đã lỡ.

local-executor bật bộ dọn rác của Autolang (`enableGC`), giống app và máy chủ Go, nên đối tượng tham chiếu vòng không làm lịch hết bộ nhớ.
