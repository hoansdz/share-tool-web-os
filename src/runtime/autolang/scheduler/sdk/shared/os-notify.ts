export const OS_NOTIFY_SDK_SOURCE = `
@native("__notify_send")
fun __notify_send(title: String, body: String, key: String): Bool

@no_constructor
class OsNotify {
    static fun send(title: String, body: String = "", key: String = ""): Bool {
        return __notify_send(title, body, key)
    }
}
`;
