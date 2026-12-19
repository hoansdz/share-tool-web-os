export const CLI_AUTOLANG = `@import("app/terminal")

class Greeting extends TerminalApplication {
    constructor() { super() }
    fun onStart() {
        val words = args()
        if (words.size() > 0) {
            this.onInput(words[0])
        } else {
            prompt("Tên của bạn?")
        }
    }
    fun onInput(value: String) {
        color("#087754")
        println("Xin chào " + value + "!")
        exit(0)
    }
    fun onInterrupt() {
        println("Đã dừng.")
    }
}`;

export function buildTerminalAutolangApp(slug: string): string {
  return `class App extends Application {
    var count: Int = 0

    constructor() {
        super()
        val saved = OsState.get("count")
        if (saved != "") {
            this.count = saved.toInt()
        }
    }

    @override
    fun onBuild(): Widget {
        return Column([
            Title("${slug}"),
            Stat(label = "Số lần bấm", value = this.count.toString(), tone = Tone.INFO),
            Button(label = "Lưu / +1", modifier = Modifier(fill = 1), onClick = {
                this.count = this.count + 1
                OsState.set("count", this.count.toString())
                Os.notify("Đã bấm nút")
            })
        ])
    }
}
`;
}

export const CLI_QUICKJS = `class Greeting extends TerminalApplication {
  onStart() {
    if (args().length) this.onInput(args().join(" "));
    else prompt("Tên của bạn?");
  }
  onInput(name) {
    color("#087754");
    println("Xin chào " + name + "!");
    exit(0);
  }
  onInterrupt() { println("Đã dừng."); }
}`;
