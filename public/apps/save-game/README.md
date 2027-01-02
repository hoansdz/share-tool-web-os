# Lưu game (`save-game`)

App mẫu cho **link API của lịch**: game offline gửi dữ liệu chơi về WebOS, gỡ game rồi cài lại vẫn lấy lại được. Người chơi không cần tài khoản, chỉ cần giữ mã khôi phục.

## Các phần

| Tệp | Việc |
| --- | --- |
| `schedule/syncSave.atl` | Nhận yêu cầu lưu hoặc tải từ game |
| `schedule/syncSave.manifest.json` | Khai báo `export`, 30 lượt gọi mỗi phút, mỗi lúc chạy một lượt |
| `shared/saves.atl` | Kiểm tra mã và tên game, đường dẫn tệp, các giới hạn |
| `main.atl` | Màn hình xem, tìm và xóa bản lưu |

Mỗi người chơi là một tệp `saves/<game>/<mã>.json` trong `OsCloud`: `{ version, savedAt, data }`.

## Mở link

1. Mở dự án trong App Studio và triển khai lịch.
2. Bấm **Lấy link API** trong menu "...", bật link, chép link và khóa vào game.
3. Xem hoặc tắt link bất cứ lúc nào trong **Lịch chạy**.

## Gọi từ game

`POST <link>` với `Authorization: Bearer <khóa>`:

```json
{ "action": "save", "game": "space-run", "code": "ABCD-1234-EFGH-5678", "version": 0, "data": "{\"level\":3}" }
```

| Trường | Ý nghĩa |
| --- | --- |
| `action` | `save` hoặc `load` |
| `game` | Tên game: a-z, 0-9, dấu `-`, tối đa 40 ký tự |
| `code` | Mã khôi phục: 16 đến 64 chữ cái không dấu hoặc chữ số. Không phân biệt hoa thường, bỏ qua `-` và dấu cách |
| `version` | Phiên bản game đã tải hoặc lưu lần gần nhất. Chưa có thì gửi `0` |
| `data` | Chuỗi bất kỳ, tối đa 60.000 ký tự. Chỉ cần khi lưu |

Kết quả nằm trong `output`: `{ status, version, data, savedAt, message }`. `savedAt` là mili giây từ 1970 (UTC).

| `status` | Game nên làm gì |
| --- | --- |
| `saved` | Ghi nhớ `version` mới |
| `loaded` | Dùng `data`, ghi nhớ `version` |
| `not_found` | Chưa có bản lưu nào với mã này |
| `conflict` | Máy chủ giữ bản khác (kèm trong `data`, `version`). Cho người chơi chọn. Muốn giữ bản trên máy thì lưu lại với `version` vừa nhận |
| `full` | Kho đã đầy (1000 bản lưu mỗi game, 20 game) |
| `invalid` | Yêu cầu sai, xem `message` |

Gửi lại đúng yêu cầu cũ khi mất mạng giữa chừng là an toàn: nếu lần trước đã lưu, máy chủ trả `saved` chứ không báo `conflict`.

Ví dụ Flutter:

```dart
Future<Map<String, dynamic>> syncSave(Map<String, dynamic> input) async {
  final response = await http.post(
    Uri.parse(apiLink),
    headers: {'Authorization': 'Bearer $apiKey', 'Content-Type': 'application/json'},
    body: jsonEncode(input),
  ).timeout(const Duration(seconds: 35));
  final body = jsonDecode(utf8.decode(response.bodyBytes)) as Map<String, dynamic>;
  if (response.statusCode != 200) throw Exception(body['code']);
  return body['output'] as Map<String, dynamic>;
}

/// Tạo một lần, lưu trên máy và cho người chơi chép lại.
String newRecoveryCode() {
  const letters = 'abcdefghjkmnpqrstuvwxyz23456789';
  final random = Random.secure();
  return List.generate(20, (_) => letters[random.nextInt(letters.length)]).join();
}
```

Game nên lưu trên máy trước rồi mới gửi lên, và chỉ gửi khi có thay đổi đáng kể (qua màn, thoát game), không gửi theo từng giây. Một lần gọi hiện mất khoảng 10–15 giây, nên hãy gửi ngầm và không bắt người chơi chờ.

## Giới hạn cần biết

- Khóa nằm trong game nên người khác có thể lấy ra được. Chỉ lưu dữ liệu chơi, không lưu thông tin riêng tư, và đừng tin điểm số gửi lên cho bảng xếp hạng có thưởng.
- Ai biết mã khôi phục thì đọc và ghi được bản lưu đó, nên mã phải ngẫu nhiên và dài.
- 30 lượt mỗi phút là tính chung cho mọi người chơi. Hợp với game nhỏ; cần nhiều hơn thì tăng `rateLimitPerMinute` (tối đa 120) rồi triển khai lại.

Test: `src/runtime/autolang/scheduler/save-game.test.ts`.
