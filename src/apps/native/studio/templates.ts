import { CLI_AUTOLANG, CLI_QUICKJS } from "../terminal/examples";
import { CUSTOM_APPS_DIR, loadCustomApp, saveCustomApp } from "@/apps/custom-apps";
import { listInstalls } from "@/lib/install-repository";
import { osFs } from "@/lib/os-fs";
import { extension, joinPath } from "@/lib/path";
import { getAutolangModule } from "@/runtime/worker/engine/autolang/framework/registry";
import { parseManifest, type ToolManifest } from "@/runtime/contracts/manifest";
import { NOTE_STUDIO_TEMPLATE } from "./note-template";
import { NOTEPAD_STUDIO_TEMPLATE } from "./notepad-template";

export type EngineChoice = "quickjs" | "autolang";

export interface ProjectTemplate {
  id: string;
  name: string;
  author?: string;
  version?: string;
  engine: EngineChoice;
  description: string;
  entry: string;
  fsPaths: string[];
  multiInstance?: boolean;
  /** Hỗ trợ giao diện điện thoại; mặc định true khi tạo manifest. */
  supportsMobile?: boolean;
  mode?: ToolManifest["mode"];
  terminal?: ToolManifest["terminal"];
  fileAssociations?: ToolManifest["fileAssociations"];
  ui?: { width: number; height: number; minWidth: number; minHeight: number };
  files: Record<string, string>;
}

export interface ProjectDiagnostic {
  id: string;
  source?: string;
  code?: string;
  severity: "error" | "warn" | "info";
  file: string;
  line?: number;
  column?: number;
  endLine?: number;
  endColumn?: number;
  message: string;
}

export function buildProjectManifest(options: {
  id: string;
  name: string;
  authorName?: string;
  version?: string;
  engine: EngineChoice;
  entry?: string;
  description?: string;
  fsPaths?: string[];
  netOrigins?: string[];
  multiInstance?: boolean;
  supportsMobile?: boolean;
  mode?: ToolManifest["mode"];
  terminal?: ToolManifest["terminal"];
  fileAssociations?: ToolManifest["fileAssociations"];
  ui?: ToolManifest["ui"];
}): ToolManifest {
  const slug =
    options.id
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, "-")
      .replace(/^-+|-+$/g, "") || "my-app";
  const safeId = slug.length >= 2 ? slug : `app-${slug}`;
  const safeVersion = (options.version ?? "").trim() || "1.0.0";
  const safeAuthor = (options.authorName ?? "").trim() || "Studio User";
  return {
    id: safeId,
    name: options.name.trim() || "Ứng dụng mới",
    version: safeVersion.slice(0, 32),
    author: { name: safeAuthor },
    engine: options.engine,
    entry: options.entry ?? (options.engine === "quickjs" ? "main.js" : "main.atl"),
    description: options.description ?? "Ứng dụng xây dựng trong WebOS App Studio",
    icon: options.engine === "quickjs" ? "monitor" : "notebook",
    multiInstance: options.multiInstance ?? true,
    supportsMobile: options.supportsMobile ?? true,
    ...(options.mode ? { mode: options.mode } : {}),
    ...(options.terminal ? { terminal: options.terminal } : {}),
    ...(options.fileAssociations ? { fileAssociations: options.fileAssociations } : {}),
    permissions: options.mode === "cli" ? { ui: false, notifications: false } : {
      ui: true,
      notifications: true,
      fs: {
        read: true,
        write: true,
        paths: options.fsPaths && options.fsPaths.length > 0 ? options.fsPaths : ["**"],
      },
      net: {
        allowedOrigins:
          options.netOrigins && options.netOrigins.length > 0
            ? options.netOrigins
            : ["https://api.demo.local"],
      },
    },
    limits: {
      maxMemoryBytes: 33_554_432,
      maxOpcodeCount: 2_000_000,
      timeoutMs: 4_000,
    },
    ui: options.ui ?? {
      width: 680,
      height: 560,
      minWidth: 360,
      minHeight: 300,
    },
  };
}

export const PROJECT_TEMPLATES: readonly ProjectTemplate[] = [
  {
    id: "blank-app",
    name: "Ứng dụng trống",
    engine: "autolang",
    entry: "main.atl",
    description: "Khung tối thiểu gồm một tiêu đề và một nút. Bắt đầu xây dựng từ đây.",
    fsPaths: [],
    multiInstance: true,
    files: {
      "main.atl": `// Ứng dụng trống — khung tối thiểu, sửa onBuild() để xây dựng giao diện
class BlankApp extends Application {
    constructor() {
        super()
    }

    @override
    fun onBuild(): Widget {
        return Column([
            Title("Ứng dụng trống"),
            Muted("Sửa main.atl để bắt đầu xây dựng ứng dụng của bạn."),
            Button(label = "Bấm thử", onClick = {
                Os.notify("Xin chào từ Ứng dụng trống")
            })
        ])
    }
}
`,
    },
  },
  NOTE_STUDIO_TEMPLATE,
  NOTEPAD_STUDIO_TEMPLATE,
  {
    id: "hello-cli",
    name: "Terminal tương tác (AutoLang)",
    engine: "autolang", mode: "cli", terminal: { commands: ["hello"] },
    entry: "main.atl", fsPaths: [], supportsMobile: true,
    description: "Nhận tham số, hỏi tên và trả kết quả ngay trong Terminal.",
    files: { "main.atl": CLI_AUTOLANG },
  },
  {
    id: "hello-js",
    name: "Terminal tương tác (QuickJS)",
    engine: "quickjs", mode: "cli", terminal: { commands: ["hello-js"] },
    entry: "main.js", fsPaths: [], supportsMobile: true,
    description: "Lệnh QuickJS có tham số, nhập liệu và Ctrl+C.",
    files: { "main.js": CLI_QUICKJS },
  },
  {
    id: "calculator",
    mode: "hybrid", terminal: { commands: ["calculator", "calc"] },
    name: "Máy tính",
    author: "WebOS Admin",
    version: "1.1.1",
    engine: "autolang",
    entry: "main.atl",
    description: "Máy tính chuẩn, khoa học, chuyển đổi đơn vị, lập trình viên kèm bộ nhớ, phím tắt OsKeyboard, OsClipboard và lịch sử OsDb",
    fsPaths: [],
    multiInstance: true,
    supportsMobile: true,
    ui: {
      width: 560,
      height: 640,
      minWidth: 360,
      minHeight: 460,
    },
    files: {
      "main.atl": `// Máy tính — Cơ bản, Khoa học, Chuyển đổi đơn vị, Lập trình viên, Bộ nhớ MC/MR/M+/M-, OsKeyboard, OsClipboard, OsPreferences & OsDb
@import("std/json")
@import("app/terminal")
@import("os/db")
@import("os/keyboard")
@import("os/clipboard")
@import("ui/navigation")
@import("ui/data")

val DB_HISTORY: String = "calc_history"
val HISTORY_LIMIT: Int = 200
val PI_VAL: Double = 3.141592653589793
val E_VAL: Double = 2.718281828459045
val LN10_VAL: Double = 2.302585092994046

enum EvalStatus {
    OK,
    INVALID_EXPR,
    DIVIDE_BY_ZERO,
    UNCLOSED_PAREN,
    DOMAIN_ERROR
}

enum CalcMode {
    STANDARD,
    SCIENTIFIC,
    CONVERTER,
    PROGRAMMER,
    HISTORY
}

fun calcModeKey(m: CalcMode): String {
    return when (m) {
        CalcMode.SCIENTIFIC -> "tab.sci"
        CalcMode.CONVERTER -> "tab.conv"
        CalcMode.PROGRAMMER -> "tab.prog"
        CalcMode.HISTORY -> "tab.hist"
        else -> "tab.std"
    }
}

fun keyToCalcMode(raw: String): CalcMode {
    return when (raw) {
        "tab.sci", "scientific" -> CalcMode.SCIENTIFIC
        "tab.conv", "converter" -> CalcMode.CONVERTER
        "tab.prog", "programmer" -> CalcMode.PROGRAMMER
        "tab.hist", "history" -> CalcMode.HISTORY
        else -> CalcMode.STANDARD
    }
}

fun evalErrorMessage(status: EvalStatus): String {
    return when (status) {
        EvalStatus.DIVIDE_BY_ZERO -> "Không thể chia cho 0"
        EvalStatus.UNCLOSED_PAREN -> "Thiếu dấu đóng ngoặc"
        EvalStatus.DOMAIN_ERROR -> "Giá trị nằm ngoài miền xác định"
        EvalStatus.INVALID_EXPR -> "Biểu thức không hợp lệ"
        else -> ""
    }
}

fun isSpaceChar(ch: Char): Bool {
    return when (ch) {
        ' ', '\\t', '\\n', '\\r' -> true
        else -> false
    }
}

fun isAlphaChar(ch: Char): Bool {
    return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')
}

fun isDigitChar(ch: Char): Bool {
    return ch >= '0' && ch <= '9'
}

fun isAllowedExprChar(ch: Char): Bool {
    if (isDigitChar(ch) || isAlphaChar(ch)) { return true }
    return when (ch) {
        '+', '-', '*', '/', '%', '^', '!', '(', ')', '.', ' ' -> true
        else -> false
    }
}

fun isValidExpr(raw: String): Bool {
    val trimmed = raw.trim()
    if (trimmed == "") { return false }
    var i: Int = 0
    while (i < trimmed.length()) {
        if (!isAllowedExprChar(trimmed[i])) {
            return false
        }
        i = i + 1
    }
    return true
}

fun isDigitOrOpen(key: String): Bool {
    if (key == "") { return false }
    val ch: Char = key[0]
    return isDigitChar(ch) || ch == '(' || isAlphaChar(ch)
}

fun absDouble(x: Double): Double {
    return if (x < 0.0) 0.0 - x else x
}

fun sqrtDouble(x: Double): Double {
    if (x < 0.0) { return 0.0 }
    if (x == 0.0) { return 0.0 }
    var guess = if (x > 1.0) x / 2.0 else 1.0
    var i: Int = 0
    while (i < 40) {
        val next = 0.5 * (guess + x / guess)
        if (absDouble(next - guess) < 0.000000000001) {
            return next
        }
        guess = next
        i = i + 1
    }
    return guess
}

fun expDouble(x: Double): Double {
    if (x == 0.0) { return 1.0 }
    val neg = x < 0.0
    val ax = if (neg) 0.0 - x else x
    if (ax > 50.0) { return if (neg) 0.0 else 1000000000000000.0 }
    var term: Double = 1.0
    var sum: Double = 1.0
    var n: Int = 1
    while (n <= 45) {
        term = term * ax / n.toDouble()
        sum = sum + term
        if (absDouble(term) < 0.0000000000001) { break }
        n = n + 1
    }
    return if (neg) 1.0 / sum else sum
}

fun lnDouble(x: Double): Double {
    if (x <= 0.0) { return 0.0 }
    var v = x
    var k: Int = 0
    while (v > 2.0) {
        v = v / E_VAL
        k = k + 1
    }
    while (v < 0.5) {
        v = v * E_VAL
        k = k - 1
    }
    val y = (v - 1.0) / (v + 1.0)
    val y2 = y * y
    var term = y
    var sum = y
    var n: Int = 1
    while (n <= 40) {
        term = term * y2
        val add = term / (2 * n + 1).toDouble()
        sum = sum + add
        if (absDouble(add) < 0.0000000000001) { break }
        n = n + 1
    }
    return 2.0 * sum + k.toDouble()
}

fun powDouble(base: Double, exponent: Double): Double {
    if (exponent == 0.0) { return 1.0 }
    val intExp = exponent.toInt()
    if (absDouble(exponent - intExp.toDouble()) < 0.000000000001) {
        val neg = intExp < 0
        val count = if (neg) 0 - intExp else intExp
        if (count <= 1000) {
            var res: Double = 1.0
            var b = base
            var e = count
            while (e > 0) {
                if (e % 2 == 1) { res = res * b }
                b = b * b
                e = e / 2
            }
            return if (neg) 1.0 / res else res
        }
    }
    if (base <= 0.0) { return 0.0 }
    return expDouble(exponent * lnDouble(base))
}

fun normalizeRad(rad: Double): Double {
    val twoPi = 2.0 * PI_VAL
    val k = (rad / twoPi).toInt()
    var r = rad - k.toDouble() * twoPi
    if (r > PI_VAL) { r = r - twoPi }
    if (r < 0.0 - PI_VAL) { r = r + twoPi }
    return r
}

fun sinRad(rad: Double): Double {
    val x = normalizeRad(rad)
    val x2 = x * x
    var term = x
    var sum = x
    var n: Int = 1
    while (n <= 20) {
        term = 0.0 - term * x2 / ((2 * n) * (2 * n + 1)).toDouble()
        sum = sum + term
        if (absDouble(term) < 0.0000000000001) { break }
        n = n + 1
    }
    return sum
}

fun cosRad(rad: Double): Double {
    val x = normalizeRad(rad)
    val x2 = x * x
    var term: Double = 1.0
    var sum: Double = 1.0
    var n: Int = 1
    while (n <= 20) {
        term = 0.0 - term * x2 / ((2 * n - 1) * (2 * n)).toDouble()
        sum = sum + term
        if (absDouble(term) < 0.0000000000001) { break }
        n = n + 1
    }
    return sum
}

fun factorialDouble(n: Int): Double {
    if (n < 0 || n > 170) { return 0.0 }
    var res: Double = 1.0
    var i: Int = 2
    while (i <= n) {
        res = res * i.toDouble()
        i = i + 1
    }
    return res
}

fun trimTrailingZeros(raw: String): String {
    val dotIdx = raw.indexOf(".")
    if (dotIdx < 0) { return raw }
    var end: Int = raw.length()
    if (end > dotIdx + 11) {
        end = dotIdx + 11
    }
    while (end > dotIdx + 1 && raw[end - 1] == '0') {
        end = end - 1
    }
    if (end == dotIdx + 1) {
        end = dotIdx
    }
    return raw.substring(0, end)
}

fun formatNumber(v: Double): String {
    var clean: Double = v
    if (clean > -0.00000000005 && clean < 0.00000000005) {
        clean = 0.0
    }
    val neg = clean < 0.0
    val absVal = if (neg) 0.0 - clean else clean
    if (absVal >= 1000000000.0) {
        return trimTrailingZeros(clean.toString())
    }
    // Double.toString() chỉ giữ 6 chữ số thập phân nên tự ghép đủ 10 chữ số.
    var whole: Int = absVal.toInt()
    val frac = absVal - whole.toDouble()
    var scaled: Int = (frac * 10000000000.0 + 0.5).toInt()
    if (scaled >= 10000000000) {
        whole = whole + 1
        scaled = 0
    }
    var digits: String = scaled.toString()
    while (digits.length() < 10) {
        digits = "0" + digits
    }
    val sign = if (neg) "-" else ""
    return trimTrailingZeros(sign + whole.toString() + "." + digits)
}

class ExprParser {
    var src: String = ""
    var pos: Int = 0
    var status: EvalStatus = EvalStatus.OK
    var useDegrees: Bool = true

    fun skipSpaces() {
        while (this.pos < this.src.length() && isSpaceChar(this.src[this.pos])) {
            this.pos = this.pos + 1
        }
    }

    fun peek(): Char {
        this.skipSpaces()
        if (this.pos >= this.src.length()) { return 0.toChar() }
        return this.src[this.pos]
    }

    fun readIdent(): String {
        this.skipSpaces()
        val start = this.pos
        while (this.pos < this.src.length()) {
            val ch: Char = this.src[this.pos]
            if (isAlphaChar(ch) || isDigitChar(ch)) {
                this.pos = this.pos + 1
            } else {
                break
            }
        }
        return this.src.substring(start, this.pos).toLowerCase()
    }

    fun parseNumber(): Double {
        this.skipSpaces()
        val start = this.pos
        var intPart: Double = 0.0
        var hasDigit: Bool = false
        while (this.pos < this.src.length()) {
            val ch: Char = this.src[this.pos]
            if (isDigitChar(ch)) {
                hasDigit = true
                intPart = intPart * 10.0 + (ch - '0').toDouble()
                this.pos = this.pos + 1
            } else {
                break
            }
        }
        var fracPart: Double = 0.0
        var scale: Double = 0.1
        if (this.pos < this.src.length() && this.src[this.pos] == '.') {
            this.pos = this.pos + 1
            while (this.pos < this.src.length()) {
                val ch: Char = this.src[this.pos]
                if (isDigitChar(ch)) {
                    hasDigit = true
                    fracPart = fracPart + (ch - '0').toDouble() * scale
                    scale = scale * 0.1
                    this.pos = this.pos + 1
                } else {
                    break
                }
            }
        }
        if (!hasDigit || this.pos == start) {
            this.status = EvalStatus.INVALID_EXPR
            return 0.0
        }
        return intPart + fracPart
    }

    fun callFunction(name: String, arg: Double): Double {
        val rad = if (this.useDegrees) arg * PI_VAL / 180.0 else arg
        return when (name) {
            "sin" -> sinRad(rad)
            "cos" -> cosRad(rad)
            "tan" -> {
                val c = cosRad(rad)
                if (absDouble(c) < 0.000000000001) {
                    this.status = EvalStatus.DOMAIN_ERROR
                    0.0
                } else {
                    sinRad(rad) / c
                }
            }
            "sqrt" -> {
                if (arg < 0.0) {
                    this.status = EvalStatus.DOMAIN_ERROR
                    0.0
                } else {
                    sqrtDouble(arg)
                }
            }
            "abs" -> absDouble(arg)
            "ln" -> {
                if (arg <= 0.0) {
                    this.status = EvalStatus.DOMAIN_ERROR
                    0.0
                } else {
                    lnDouble(arg)
                }
            }
            "log", "log10" -> {
                if (arg <= 0.0) {
                    this.status = EvalStatus.DOMAIN_ERROR
                    0.0
                } else {
                    lnDouble(arg) / LN10_VAL
                }
            }
            "exp" -> expDouble(arg)
            else -> {
                this.status = EvalStatus.INVALID_EXPR
                0.0
            }
        }
    }

    fun parsePrimary(): Double {
        if (this.status != EvalStatus.OK) { return 0.0 }
        val ch = this.peek()
        if (ch == '(') {
            this.pos = this.pos + 1
            val v = this.parseExpr()
            if (this.peek() != ')') {
                this.status = EvalStatus.UNCLOSED_PAREN
                return 0.0
            }
            this.pos = this.pos + 1
            return v
        }
        if (isAlphaChar(ch)) {
            val ident = this.readIdent()
            if (ident == "pi") { return PI_VAL }
            if (ident == "e") { return E_VAL }
            if (this.peek() != '(') {
                this.status = EvalStatus.INVALID_EXPR
                return 0.0
            }
            this.pos = this.pos + 1
            val arg = this.parseExpr()
            if (this.peek() != ')') {
                this.status = EvalStatus.UNCLOSED_PAREN
                return 0.0
            }
            this.pos = this.pos + 1
            return this.callFunction(ident, arg)
        }
        return this.parseNumber()
    }

    fun parsePostfix(): Double {
        var v = this.parsePrimary()
        while (this.status == EvalStatus.OK && this.peek() == '!') {
            this.pos = this.pos + 1
            val n = v.toInt()
            if (n < 0 || n > 170 || absDouble(v - n.toDouble()) > 0.000000001) {
                this.status = EvalStatus.DOMAIN_ERROR
                return 0.0
            }
            v = factorialDouble(n)
        }
        return v
    }

    fun parsePower(): Double {
        val base = this.parsePostfix()
        if (this.status != EvalStatus.OK) { return 0.0 }
        if (this.peek() == '^') {
            this.pos = this.pos + 1
            val expVal = this.parseUnary()
            if (this.status != EvalStatus.OK) { return 0.0 }
            if (base < 0.0 && absDouble(expVal - expVal.toInt().toDouble()) > 0.000000001) {
                this.status = EvalStatus.DOMAIN_ERROR
                return 0.0
            }
            return powDouble(base, expVal)
        }
        return base
    }

    fun parseUnary(): Double {
        if (this.status != EvalStatus.OK) { return 0.0 }
        val ch: Char = this.peek()
        if (ch == '+') {
            this.pos = this.pos + 1
            return this.parseUnary()
        }
        if (ch == '-') {
            this.pos = this.pos + 1
            return 0.0 - this.parseUnary()
        }
        return this.parsePower()
    }

    fun parseTerm(): Double {
        var left = this.parseUnary()
        while (this.status == EvalStatus.OK) {
            val op: Char = this.peek()
            if (op == '*') {
                this.pos = this.pos + 1
                left = left * this.parseUnary()
            } else if (op == '/') {
                this.pos = this.pos + 1
                val right = this.parseUnary()
                if (right == 0.0) {
                    this.status = EvalStatus.DIVIDE_BY_ZERO
                    return 0.0
                }
                left = left / right
            } else if (op == '%') {
                this.pos = this.pos + 1
                val right = this.parseUnary()
                if (right == 0.0) {
                    this.status = EvalStatus.DIVIDE_BY_ZERO
                    return 0.0
                }
                val q = (left / right).toInt()
                left = left - q.toDouble() * right
            } else {
                break
            }
        }
        return left
    }

    fun parseExpr(): Double {
        var left = this.parseTerm()
        while (this.status == EvalStatus.OK) {
            val op: Char = this.peek()
            if (op == '+') {
                this.pos = this.pos + 1
                left = left + this.parseTerm()
            } else if (op == '-') {
                this.pos = this.pos + 1
                left = left - this.parseTerm()
            } else {
                break
            }
        }
        return left
    }

    fun evaluateDouble(input: String): Double {
        val trimmed = input.trim()
        if (trimmed == "") { return 0.0 }
        this.src = trimmed
        this.pos = 0
        this.status = EvalStatus.OK
        val value = this.parseExpr()
        this.skipSpaces()
        if (this.status == EvalStatus.OK && this.pos < this.src.length()) {
            this.status = EvalStatus.INVALID_EXPR
        }
        if (this.status != EvalStatus.OK) { return 0.0 }
        return value
    }

    fun evaluate(input: String): String {
        val value = this.evaluateDouble(input)
        if (this.status != EvalStatus.OK) { return "" }
        return formatNumber(value)
    }
}

fun convertUnit(value: Double, group: String, fromUnit: String, toUnit: String): Double {
    if (group == "Nhiệt độ") {
        val c = when (fromUnit) {
            "F" -> (value - 32.0) * 5.0 / 9.0
            "K" -> value - 273.15
            else -> value
        }
        return when (toUnit) {
            "F" -> c * 9.0 / 5.0 + 32.0
            "K" -> c + 273.15
            else -> c
        }
    }
    val factorFrom = when (group) {
        "Độ dài" -> when (fromUnit) {
            "km" -> 1000.0
            "cm" -> 0.01
            "mm" -> 0.001
            "mi" -> 1609.344
            "ft" -> 0.3048
            "in" -> 0.0254
            else -> 1.0
        }
        "Khối lượng" -> when (fromUnit) {
            "g" -> 0.001
            "mg" -> 0.000001
            "lb" -> 0.45359237
            "oz" -> 0.028349523125
            else -> 1.0
        }
        "Dữ liệu" -> when (fromUnit) {
            "KB" -> 1024.0
            "MB" -> 1048576.0
            "GB" -> 1073741824.0
            "TB" -> 1099511627776.0
            else -> 1.0
        }
        else -> when (fromUnit) {
            "min" -> 60.0
            "h" -> 3600.0
            "day" -> 86400.0
            else -> 1.0
        }
    }
    val factorTo = when (group) {
        "Độ dài" -> when (toUnit) {
            "km" -> 1000.0
            "cm" -> 0.01
            "mm" -> 0.001
            "mi" -> 1609.344
            "ft" -> 0.3048
            "in" -> 0.0254
            else -> 1.0
        }
        "Khối lượng" -> when (toUnit) {
            "g" -> 0.001
            "mg" -> 0.000001
            "lb" -> 0.45359237
            "oz" -> 0.028349523125
            else -> 1.0
        }
        "Dữ liệu" -> when (toUnit) {
            "KB" -> 1024.0
            "MB" -> 1048576.0
            "GB" -> 1073741824.0
            "TB" -> 1099511627776.0
            else -> 1.0
        }
        else -> when (toUnit) {
            "min" -> 60.0
            "h" -> 3600.0
            "day" -> 86400.0
            else -> 1.0
        }
    }
    return value * factorFrom / factorTo
}

fun unitsForGroup(group: String): String[] {
    return when (group) {
        "Độ dài" -> ["m", "km", "cm", "mm", "mi", "ft", "in"]
        "Khối lượng" -> ["kg", "g", "mg", "lb", "oz"]
        "Nhiệt độ" -> ["C", "F", "K"]
        "Dữ liệu" -> ["B", "KB", "MB", "GB", "TB"]
        else -> ["s", "min", "h", "day"]
    }
}

fun digitValue(ch: Char): Int {
    if (ch >= '0' && ch <= '9') { return ch - '0' }
    if (ch >= 'a' && ch <= 'f') { return 10 + (ch - 'a') }
    if (ch >= 'A' && ch <= 'F') { return 10 + (ch - 'A') }
    return -1
}

fun parseIntBase(raw: String, base: Int): Int {
    val t = raw.trim()
    if (t == "") { return 0 }
    var neg = false
    var i: Int = 0
    if (t[0] == '-') {
        neg = true
        i = 1
    }
    var acc: Int = 0
    while (i < t.length()) {
        val d = digitValue(t[i])
        if (d < 0 || d >= base) { return 0 }
        acc = acc * base + d
        i = i + 1
    }
    return if (neg) 0 - acc else acc
}

fun formatIntBase(num: Int, base: Int): String {
    if (num == 0) { return "0" }
    val digits = "0123456789ABCDEF"
    val neg = num < 0
    var v = if (neg) 0 - num else num
    var rev: String = ""
    while (v > 0) {
        val rem = v % base
        rev = digits.substring(rem, rem + 1) + rev
        v = v / base
    }
    return if (neg) "-" + rev else rev
}

fun bitwiseOp(a: Int, b: Int, op: String): Int {
    if (op == "SHL") {
        var r = a
        var k: Int = 0
        while (k < b && k < 31) {
            r = r * 2
            k = k + 1
        }
        return r
    }
    if (op == "SHR") {
        var r = a
        var k: Int = 0
        while (k < b && k < 31) {
            r = r / 2
            k = k + 1
        }
        return r
    }
    var res: Int = 0
    var bit: Int = 1
    var va = if (a < 0) 0 else a
    var vb = if (b < 0) 0 else b
    var i: Int = 0
    while (i < 30) {
        val ba = va % 2
        val bb = vb % 2
        val outBit = when (op) {
            "AND" -> if (ba == 1 && bb == 1) 1 else 0
            "OR" -> if (ba == 1 || bb == 1) 1 else 0
            "XOR" -> if (ba != bb) 1 else 0
            else -> 0
        }
        if (outBit == 1) { res = res + bit }
        va = va / 2
        vb = vb / 2
        bit = bit * 2
        i = i + 1
    }
    return res
}

class CalcHistoryItem(
    var id: String,
    var expr: String,
    var result: String,
    var mode: String,
    var at: String,
    var timestampMs: Int
)

// OsDb trả về bản ghi { id, value, createdAt, updatedAt }; dữ liệu của app nằm trong value.
class CalcHistoryRecord(var id: String, var value: CalcHistoryItem)
class CalcHistoryPage(var items: Array<CalcHistoryRecord>)

fun loadCalcHistory(): Array<CalcHistoryItem> {
    try {
        val rawJson = OsDb.query(DB_HISTORY, "", "createdAt", "desc", 0, HISTORY_LIMIT)
        val page = Json.decodeFromString<CalcHistoryPage>(rawJson)
        val raw = page.items
        var out: Array<CalcHistoryItem> = []
        var i: Int = 0
        while (i < raw.size()) {
            val rec = raw[i]
            val r = rec.value
            val rid = r.id + ""
            val rexpr = r.expr + ""
            val rres = r.result + ""
            // Bản cũ dựng lại 6 dòng "mig-" mỗi lần mở: bỏ dòng đã có bản ghi gốc.
            var duplicate: Bool = false
            if (rid.startsWith("mig-")) {
                var k: Int = 0
                while (k < raw.size() && !duplicate) {
                    val otherRec = raw[k]
                    val o = otherRec.value
                    val oid = o.id + ""
                    val oexpr = o.expr + ""
                    val ores = o.result + ""
                    if (!oid.startsWith("mig-") && oexpr == rexpr && ores == rres) { duplicate = true }
                    k = k + 1
                }
            }
            if (!duplicate) {
                out.add(CalcHistoryItem(rid, rexpr, rres, r.mode + "", r.at + "", r.timestampMs))
            }
            i = i + 1
        }
        // Dữ liệu gần như đã đúng thứ tự, nên sắp xếp chèn chỉ tốn một lượt.
        var a: Int = 1
        while (a < out.size()) {
            var b: Int = a
            while (b > 0 && out[b].timestampMs > out[b - 1].timestampMs) {
                val tmp = out[b]
                out[b] = out[b - 1]
                out[b - 1] = tmp
                b = b - 1
            }
            a = a + 1
        }
        return out
    } catch (e) {
        return []
    }
}

class CalculatorCommand extends TerminalApplication {
    constructor() { super() }

    fun onStart() {
        val argv = args()
        if (argv.size() > 0) {
            var joined: String = ""
            var i: Int = 0
            while (i < argv.size()) {
                if (i > 0) { joined = joined + " " }
                joined = joined + argv[i]
                i = i + 1
            }
            this.onInput(joined)
        } else {
            prompt("Biểu thức?")
        }
    }

    fun onInput(value: String) {
        if (!isValidExpr(value)) {
            println("Chỉ nhập biểu thức số học.")
            exit(1)
            return
        }
        val parser = ExprParser()
        val out = parser.evaluate(value)
        if (parser.status != EvalStatus.OK) {
            println(evalErrorMessage(parser.status))
            exit(1)
            return
        }
        println(out)
    }
}

class CalculatorApp extends Application {
    var mode: CalcMode = CalcMode.STANDARD
    var expr: String = "0"
    var lastResult: String = "0"
    var memory: Double = 0.0
    var useDegrees: Bool = true
    var history: Array<CalcHistoryItem> = []
    var historySearch: String = rememberSaveable("historySearch", "")

    var convGroup: String = rememberSaveable("convGroup", "Độ dài")
    var convFrom: String = rememberSaveable("convFrom", "m")
    var convTo: String = rememberSaveable("convTo", "km")
    var convInput: String = rememberSaveable("convInput", "1000")

    var progBase: String = rememberSaveable("progBase", "DEC")
    var progA: String = rememberSaveable("progA", "42")
    var progB: String = rememberSaveable("progB", "15")
    var progOp: String = rememberSaveable("progOp", "AND")

    constructor() {
        super()
        this.expr = OsState.get("expr", "0")
        this.lastResult = OsState.get("last_result", this.expr)
        this.mode = keyToCalcMode(OsPreferences.getString("calc_mode", "tab.std"))
        this.useDegrees = OsPreferences.getBool("angle_deg", true)
        val memStr = OsPreferences.getString("memory", "0")
        this.memory = if (memStr != "") memStr.toDouble() else 0.0
        this.history = loadCalcHistory()

        if (this.history.size() == 0) {
            val savedHist = OsState.get("history")
            if (savedHist != "") {
                val baseMs = OsTime.now()
                var idx: Int = 0
                for (line in savedHist.split("\\n")) {
                    val eqIdx = line.indexOf(" = ")
                    if (eqIdx > 0) {
                        val ePart = line.substring(0, eqIdx)
                        val rPart = line.substring(eqIdx + 3, line.length())
                        val hid = "mig-" + idx.toString()
                        val item = CalcHistoryItem(hid, ePart, rPart, "Cơ bản", OsTime.local(), baseMs - idx * 1000)
                        val payload: String = Json.encodeToString(item)
                        OsDb.put(DB_HISTORY, hid, payload)
                        this.history.add(item)
                        idx = idx + 1
                    }
                }
            }
        }
        this.registerShortcuts()
    }

    fun registerShortcuts() {
        OsKeyboard.register("calc.eval", "Enter")
        OsKeyboard.register("calc.clear", "Escape")
        OsKeyboard.register("calc.copy", "Ctrl+Shift+C")
        OsKeyboard.register("calc.mode.std", "Alt+1")
        OsKeyboard.register("calc.mode.sci", "Alt+2")
        OsKeyboard.register("calc.mode.conv", "Alt+3")
        OsKeyboard.register("calc.mode.prog", "Alt+4")
        OsKeyboard.register("calc.mode.hist", "Alt+5")
    }

    @override
    fun onShortcut(id: String) {
        when (id) {
            "calc.eval" -> this.evaluateCurrent()
            "calc.clear" -> {
                this.expr = "0"
                OsState.set("expr", "0")
            }
            "calc.copy" -> this.copyResult(this.lastResult)
            "calc.mode.std" -> this.switchMode(CalcMode.STANDARD)
            "calc.mode.sci" -> this.switchMode(CalcMode.SCIENTIFIC)
            "calc.mode.conv" -> this.switchMode(CalcMode.CONVERTER)
            "calc.mode.prog" -> this.switchMode(CalcMode.PROGRAMMER)
            "calc.mode.hist" -> this.switchMode(CalcMode.HISTORY)
            else -> {}
        }
    }

    fun switchMode(next: CalcMode) {
        this.mode = next
        OsPreferences.setString("calc_mode", calcModeKey(next))
    }

    fun saveLegacyHistoryMirror() {
        val list = this.history
        var out: String = ""
        var i: Int = 0
        while (i < list.size() && i < 6) {
            val h = list[i]
            val line = (h.expr + "") + " = " + (h.result + "")
            if (i > 0) { out = out + "\\n" }
            out = out + line
            i = i + 1
        }
        OsState.set("history", out)
    }

    fun addHistory(expression: String, result: String, modeLabel: String) {
        val nowMs = OsTime.now()
        val hid = "c-" + nowMs.toString() + "-" + this.history.size().toString()
        val entry = CalcHistoryItem(hid, expression, result, modeLabel, OsTime.local(), nowMs)
        val payload: String = Json.encodeToString(entry)
        if (OsDb.count(DB_HISTORY) >= HISTORY_LIMIT && this.history.size() > 0) {
            val oldest = this.history[this.history.size() - 1]
            val oldestId = oldest.id + ""
            OsDb.remove(DB_HISTORY, oldestId)
        }
        OsDb.put(DB_HISTORY, hid, payload)

        var next: Array<CalcHistoryItem> = [entry]
        val prev = this.history
        var i: Int = 0
        while (i < prev.size() && i < 199) {
            val p = prev[i]
            next.add(CalcHistoryItem(p.id + "", p.expr + "", p.result + "", p.mode + "", p.at + "", p.timestampMs))
            i = i + 1
        }
        this.history = next
        this.saveLegacyHistoryMirror()
    }

    fun copyResult(value: String) {
        OsClipboard.set(value)
        OsUi.toast("Đã sao chép kết quả: " + value, Tone.INFO)
    }

    fun press(key: String) {
        if (this.expr == "0" && isDigitOrOpen(key)) {
            this.expr = key
        } else {
            this.expr = this.expr + key
        }
        OsState.set("expr", this.expr)
    }

    fun evaluateCurrent() {
        if (!isValidExpr(this.expr)) {
            Os.notify("Biểu thức không hợp lệ", Tone.ERROR)
            return
        }
        val parser = ExprParser()
        parser.useDegrees = this.useDegrees
        val out = parser.evaluate(this.expr)
        if (parser.status != EvalStatus.OK) {
            Os.notify(evalErrorMessage(parser.status), Tone.ERROR)
            return
        }
        val mLabel = if (this.mode == CalcMode.SCIENTIFIC) "Khoa học" else "Cơ bản"
        this.addHistory(this.expr, out, mLabel)
        this.expr = out
        this.lastResult = out
        OsState.set("expr", out)
        OsState.set("last_result", out)
    }

    fun memoryAction(op: String) {
        if (op == "MC") {
            this.memory = 0.0
            OsPreferences.setString("memory", "0")
            OsUi.toast("Đã xóa bộ nhớ", Tone.INFO)
            return
        }
        if (op == "MR") {
            val memStr = formatNumber(this.memory)
            this.expr = memStr
            OsState.set("expr", memStr)
            return
        }
        val parser = ExprParser()
        parser.useDegrees = this.useDegrees
        val curVal = parser.evaluateDouble(this.expr)
        if (parser.status != EvalStatus.OK) {
            Os.notify(evalErrorMessage(parser.status), Tone.ERROR)
            return
        }
        if (op == "M+") {
            this.memory = this.memory + curVal
        } else if (op == "M-") {
            this.memory = this.memory - curVal
        }
        val saved = formatNumber(this.memory)
        OsPreferences.setString("memory", saved)
        OsUi.toast("Bộ nhớ: " + saved, Tone.INFO)
    }

    fun keyBtn(label: String, symbol: String): Widget {
        return Button(
            label = label,
            tone = ButtonTone.GHOST,
            modifier = Modifier(fill = 1),
            onClick = { this.press(symbol) }
        )
    }

    fun buildMemoryRow(): Widget {
        return Row([
            Badge("M = " + formatNumber(this.memory), Tone.INFO),
            Button("MC", tone = ButtonTone.GHOST, modifier = Modifier(fill = 1), onClick = { this.memoryAction("MC") }),
            Button("MR", tone = ButtonTone.GHOST, modifier = Modifier(fill = 1), onClick = { this.memoryAction("MR") }),
            Button("M+", tone = ButtonTone.GHOST, modifier = Modifier(fill = 1), onClick = { this.memoryAction("M+") }),
            Button("M-", tone = ButtonTone.GHOST, modifier = Modifier(fill = 1), onClick = { this.memoryAction("M-") })
        ], gap = 6)
    }

    fun buildExprPanel(showScientific: Bool): Widget {
        val histList = this.history
        var recentLines: String[] = []
        var i: Int = 0
        while (i < histList.size() && i < 5) {
            val h = histList[i]
            recentLines.add((h.expr + "") + " = " + (h.result + ""))
            i = i + 1
        }
        val recentWidget: Widget = if (recentLines.size() > 0) {
            Items(recentLines)
        } else {
            Muted("Chưa có phép tính nào.")
        }

        var sciRows: Widget[] = []
        if (showScientific) {
            sciRows.add(Row([
                Button(
                    label = if (this.useDegrees) "DEG" else "RAD",
                    tone = ButtonTone.PRIMARY,
                    modifier = Modifier(fill = 1),
                    onClick = {
                        this.useDegrees = !this.useDegrees
                        OsPreferences.setBool("angle_deg", this.useDegrees)
                    }
                ),
                this.keyBtn("sin", "sin("),
                this.keyBtn("cos", "cos("),
                this.keyBtn("tan", "tan("),
                this.keyBtn("sqrt", "sqrt(")
            ], gap = 6))
            sciRows.add(Row([
                this.keyBtn("ln", "ln("),
                this.keyBtn("log", "log("),
                this.keyBtn("exp", "exp("),
                this.keyBtn("abs", "abs("),
                this.keyBtn("x^y", "^")
            ], gap = 6))
            sciRows.add(Row([
                this.keyBtn("pi", "pi"),
                this.keyBtn("e", "e"),
                this.keyBtn("n!", "!"),
                this.keyBtn("x^2", "^2"),
                this.keyBtn("1/x", "1/(")
            ], gap = 6))
        }

        var children: Widget[] = [
            Panel([
                Input(
                    label = "Biểu thức",
                    // Số 0 ban đầu là gợi ý, không phải chữ thật: gõ trước nó sẽ không ra "70".
                    value = if (this.expr == "0") "" else this.expr,
                    placeholder = "0",
                    id = "calc.expr",
                    onChange = { next ->
                        this.expr = if (next != "") next else "0"
                        OsState.set("expr", this.expr)
                    }
                ),
                this.buildMemoryRow(),
                Row([
                    Button(
                        label = "AC",
                        tone = ButtonTone.GHOST,
                        modifier = Modifier(fill = 1),
                        onClick = {
                            this.expr = "0"
                            OsState.set("expr", "0")
                        }
                    ),
                    this.keyBtn("(", "("),
                    this.keyBtn(")", ")"),
                    Button(
                        label = "⌫",
                        tone = ButtonTone.GHOST,
                        modifier = Modifier(fill = 1),
                        onClick = {
                            if (this.expr.length() > 1) {
                                this.expr = this.expr.substring(0, this.expr.length() - 1)
                            } else {
                                this.expr = "0"
                            }
                            OsState.set("expr", this.expr)
                        }
                    ),
                    Button(
                        label = "Sao chép",
                        tone = ButtonTone.GHOST,
                        modifier = Modifier(fill = 1),
                        onClick = { this.copyResult(this.expr) }
                    ),
                    Button(
                        label = "=",
                        tone = ButtonTone.PRIMARY,
                        modifier = Modifier(fill = 1),
                        onClick = { this.evaluateCurrent() }
                    )
                ], gap = 6)
            ])
        ]

        var keypadChildren: Widget[] = []
        var sIdx: Int = 0
        while (sIdx < sciRows.size()) {
            keypadChildren.add(sciRows[sIdx])
            sIdx = sIdx + 1
        }
        keypadChildren.add(Row([this.keyBtn("7", "7"), this.keyBtn("8", "8"), this.keyBtn("9", "9"), this.keyBtn("÷", "/")], gap = 6))
        keypadChildren.add(Row([this.keyBtn("4", "4"), this.keyBtn("5", "5"), this.keyBtn("6", "6"), this.keyBtn("×", "*")], gap = 6))
        keypadChildren.add(Row([this.keyBtn("1", "1"), this.keyBtn("2", "2"), this.keyBtn("3", "3"), this.keyBtn("−", "-")], gap = 6))
        keypadChildren.add(Row([this.keyBtn("0", "0"), this.keyBtn(".", "."), this.keyBtn("mod", "%"), this.keyBtn("+", "+")], gap = 6))

        children.add(Panel(keypadChildren))
        children.add(Card("Phép tính gần đây", [recentWidget]))
        children.add(Muted("Phím tắt: Enter tính toán · Escape xóa · Ctrl+Shift+C sao chép · Alt+1..5 chuyển chế độ"))
        return Column(children, gap = 8)
    }

    fun buildConverterView(): Widget {
        val units = unitsForGroup(this.convGroup)
        val rawVal = this.convInput.trim()
        val inputNum = if (rawVal != "") rawVal.toDouble() else 0.0
        val outNum = convertUnit(inputNum, this.convGroup, this.convFrom, this.convTo)
        val outStr = formatNumber(outNum)

        return Column([
            Card("Chuyển đổi đơn vị", [
                Select(
                    label = "Nhóm đơn vị",
                    value = this.convGroup,
                    options = ["Độ dài", "Khối lượng", "Nhiệt độ", "Dữ liệu", "Thời gian"],
                    id = "conv.group",
                    onChange = { next ->
                        this.convGroup = next
                        val nextUnits = unitsForGroup(next)
                        this.convFrom = nextUnits[0]
                        this.convTo = if (nextUnits.size() > 1) nextUnits[1] else nextUnits[0]
                    }
                ),
                Input(
                    label = "Giá trị cần đổi",
                    value = this.convInput,
                    placeholder = "Nhập số...",
                    id = "conv.input",
                    onChange = { v -> this.convInput = v }
                ),
                Row([
                    Select(
                        label = "Từ",
                        value = this.convFrom,
                        options = units,
                        modifier = Modifier(fill = 1),
                        id = "conv.from",
                        onChange = { v -> this.convFrom = v }
                    ),
                    Select(
                        label = "Sang",
                        value = this.convTo,
                        options = units,
                        modifier = Modifier(fill = 1),
                        id = "conv.to",
                        onChange = { v -> this.convTo = v }
                    )
                ], gap = 8),
                Stat("Kết quả chuyển đổi", outStr + " " + this.convTo, this.convInput + " " + this.convFrom + " = " + outStr + " " + this.convTo, Tone.INFO),
                Row([
                    Button(
                        label = "Đảo chiều",
                        tone = ButtonTone.GHOST,
                        modifier = Modifier(fill = 1),
                        onClick = {
                            val tmp = this.convFrom
                            this.convFrom = this.convTo
                            this.convTo = tmp
                        }
                    ),
                    Button(
                        label = "Sao chép",
                        tone = ButtonTone.PRIMARY,
                        modifier = Modifier(fill = 1),
                        onClick = { this.copyResult(outStr) }
                    )
                ], gap = 8)
            ])
        ], gap = 10)
    }

    fun buildProgrammerView(): Widget {
        val baseNum = when (this.progBase) {
            "HEX" -> 16
            "OCT" -> 8
            "BIN" -> 2
            else -> 10
        }
        val aVal = parseIntBase(this.progA, baseNum)
        val bVal = parseIntBase(this.progB, baseNum)
        val resVal = bitwiseOp(aVal, bVal, this.progOp)

        return Column([
            Card("Chế độ lập trình viên", [
                Row([
                    Select(
                        label = "Hệ cơ số nhập",
                        value = this.progBase,
                        options = ["DEC", "HEX", "OCT", "BIN"],
                        modifier = Modifier(fill = 1),
                        id = "prog.base",
                        onChange = { v -> this.progBase = v }
                    ),
                    Select(
                        label = "Phép toán Bitwise",
                        value = this.progOp,
                        options = ["AND", "OR", "XOR", "SHL", "SHR"],
                        modifier = Modifier(fill = 1),
                        id = "prog.op",
                        onChange = { v -> this.progOp = v }
                    )
                ], gap = 8),
                Row([
                    Input(
                        label = "Số A (" + this.progBase + ")",
                        value = this.progA,
                        modifier = Modifier(fill = 1),
                        id = "prog.a",
                        onChange = { v -> this.progA = v }
                    ),
                    Input(
                        label = "Số B (" + this.progBase + ")",
                        value = this.progB,
                        modifier = Modifier(fill = 1),
                        id = "prog.b",
                        onChange = { v -> this.progB = v }
                    )
                ], gap = 8),
                Grid(2, [
                    Stat("DEC (Số A)", aVal.toString(), "Kết quả " + this.progOp + ": " + resVal.toString(), Tone.INFO),
                    Stat("HEX (Số A)", "0x" + formatIntBase(aVal, 16), "Kết quả: 0x" + formatIntBase(resVal, 16), Tone.INFO),
                    Stat("OCT (Số A)", formatIntBase(aVal, 8), "Kết quả: " + formatIntBase(resVal, 8), Tone.INFO),
                    Stat("BIN (Số A)", formatIntBase(aVal, 2), "Kết quả: " + formatIntBase(resVal, 2), Tone.INFO)
                ], gap = 8),
                Row([
                    Button(
                        label = "Sao chép DEC",
                        tone = ButtonTone.GHOST,
                        modifier = Modifier(fill = 1),
                        onClick = { this.copyResult(resVal.toString()) }
                    ),
                    Button(
                        label = "Sao chép HEX",
                        tone = ButtonTone.PRIMARY,
                        modifier = Modifier(fill = 1),
                        onClick = { this.copyResult("0x" + formatIntBase(resVal, 16)) }
                    )
                ], gap = 8)
            ])
        ], gap = 10)
    }

    fun buildHistoryView(): Widget {
        val q = this.historySearch.trim().toLowerCase()
        val list = this.history
        var rows: String[] = []
        var latestRes: String = ""
        var i: Int = 0
        while (i < list.size()) {
            val h = list[i]
            val hexpr = h.expr + ""
            val hres = h.result + ""
            val hmode = h.mode + ""
            val hat = h.at + ""
            if (q == "" || hexpr.toLowerCase().contains(q) || hres.toLowerCase().contains(q) || hmode.toLowerCase().contains(q)) {
                rows.add(Cells([hexpr, hres, hmode, hat]))
                if (latestRes == "") { latestRes = hres }
            }
            i = i + 1
        }
        val tableWidget: Widget = if (rows.size() > 0) {
            LazyTable(
                caption = "Tìm thấy " + rows.size().toString() + " phép tính",
                columns = ["Biểu thức", "Kết quả", "Chế độ", "Thời điểm"],
                rows = rows,
                pageSize = 20,
                height = 320,
                searchable = false,
                id = "calc.hist.table"
            )
        } else {
            Muted("Không có phép tính nào phù hợp.")
        }

        return Column([
            Card("Lịch sử phép tính", [
                Input(
                    label = "Tìm kiếm lịch sử",
                    value = this.historySearch,
                    placeholder = "Nhập biểu thức hoặc kết quả...",
                    id = "calc.hist.search",
                    onChange = { v -> this.historySearch = v }
                ),
                tableWidget,
                Row([
                    Button(
                        label = "Sao chép mới nhất",
                        tone = ButtonTone.GHOST,
                        modifier = Modifier(fill = 1),
                        onClick = {
                            if (latestRes != "") {
                                this.copyResult(latestRes)
                            }
                        }
                    ),
                    Button(
                        label = "Xóa lịch sử",
                        tone = ButtonTone.GHOST,
                        onClick = {
                            OsDb.clear(DB_HISTORY)
                            this.history = []
                            OsState.set("history", "")
                            OsUi.toast("Đã xóa toàn bộ lịch sử phép tính", Tone.INFO)
                        }
                    )
                ], gap = 8)
            ])
        ], gap = 10)
    }

    @override
    fun onBuild(): Widget {
        val activeId = calcModeKey(this.mode)
        val content: Widget = when (this.mode) {
            CalcMode.SCIENTIFIC -> this.buildExprPanel(true)
            CalcMode.CONVERTER -> this.buildConverterView()
            CalcMode.PROGRAMMER -> this.buildProgrammerView()
            CalcMode.HISTORY -> this.buildHistoryView()
            else -> this.buildExprPanel(false)
        }
        return Column([
            Title("Máy tính"),
            Tabs(
                tabs = [
                    Tab("tab.std", "Cơ bản"),
                    Tab("tab.sci", "Khoa học"),
                    Tab("tab.conv", "Đơn vị"),
                    Tab("tab.prog", "Lập trình"),
                    Tab("tab.hist", "Lịch sử")
                ],
                active = activeId,
                content = content,
                id = "calc.tabs",
                onSelect = { tabId -> this.switchMode(keyToCalcMode(tabId)) }
            )
        ], gap = 8)
    }
}
`,
    },
  },
  {
    id: "markdown-preview",
    name: "Đọc Markdown",
    author: "WebOS Admin",
    engine: "autolang",
    entry: "main.atl",
    description: "Đọc và phân tích nhanh tài liệu Markdown trong ~/Documents, viết bằng Autolang",
    fsPaths: ["**"],
    multiInstance: true,
    supportsMobile: true,
    fileAssociations: [
      {
        extensions: ["md", "markdown", "txt"],
        label: "Xem trước tài liệu Markdown",
        role: "viewer",
      },
    ],
    ui: {
      width: 620,
      height: 560,
      minWidth: 380,
      minHeight: 360,
    },
    files: {
      "main.atl": `// Đọc Markdown — phân tích tài liệu trong ~/Documents bằng Autolang chuẩn hóa
@import("os/fs")
@import("os/editor")
@import("ui/editor")
@import("ui/data")

fun listContains(arr: String[], target: String): Bool {
    for (item in arr) {
        if (item == target) { return true }
    }
    return false
}

fun stripHeadingPrefix(line: String): String {
    var i: Int = 0
    while (i < line.length() && line[i] == '#') {
        i = i + 1
    }
    while (i < line.length() && line[i] == ' ') {
        i = i + 1
    }
    return line.substring(i, line.length())
}

class MarkdownPreviewApp extends Application {
    var selectedFile: String = ""

    constructor() {
        super()
        this.selectedFile = OsState.get("file")
    }

    fun resolveOptions(): String[] {
        var options: String[] = []
        val launchFile = OsApp.launchFile()
        if (launchFile != "") {
            options.add(launchFile)
        }
        if (!listContains(options, "README.md")) {
            options.add("README.md")
        }
        val docs = OsFs.listEntries("Documents")
        var i: Int = 0
        while (i < docs.size()) {
            val entry = docs[i]
            val entryPath = entry.path
            val entryKind = entry.kind
            if (entryKind == "file" && !listContains(options, entryPath)) {
                options.add(entryPath)
            }
            i = i + 1
        }
        return options
    }

    @override
    fun onCreate() {
        val options = this.resolveOptions()
        val launchFile = OsApp.launchFile()
        var chosen = this.selectedFile
        if (launchFile != "") {
            chosen = launchFile
        }
        if (chosen == "" || !listContains(options, chosen)) {
            chosen = options[0]
        }
        this.selectedFile = chosen
        OsState.set("file", chosen)
        OsWindow.setTitle("Đọc Markdown — " + chosen)
    }

    @override
    fun onBuild(): Widget {
        val options = this.resolveOptions()
        var chosen = this.selectedFile
        if (chosen == "" || !listContains(options, chosen)) {
            chosen = options[0]
        }

        val content = if (OsFs.exists(chosen) && OsFs.isFile(chosen)) {
            OsFs.readText(chosen)
        } else {
            "Không đọc được tệp " + chosen
        }

        val lines = OsText.lines(content)
        val stats = OsText.stats(content)
        var headings: String[] = []
        for (line in lines) {
            val trimmed = line.trim()
            if (trimmed.startsWith("#")) {
                headings.add(stripHeadingPrefix(trimmed))
            }
        }

        var bodyChildren: Widget[] = [
            Title("Đọc Markdown"),
            Row([
                Select(
                    label = "Chọn tài liệu",
                    value = chosen,
                    options = options,
                    modifier = Modifier(fill = 1),
                    onChange = { next ->
                        this.selectedFile = next
                        OsState.set("file", next)
                        OsWindow.setTitle("Đọc Markdown — " + next)
                    }
                ),
                Button(label = "Làm mới", tone = ButtonTone.GHOST, onClick = {})
            ]),
            Row([
                Stat("Số dòng", stats.lines.toString(), chosen, Tone.INFO, Modifier(fill = 1)),
                Stat("Số từ", stats.words.toString(), headings.size().toString() + " tiêu đề", Tone.INFO, Modifier(fill = 1))
            ]),
            Markdown(content)
        ]

        if (headings.size() > 0) {
            bodyChildren.add(Card("Mục lục", [Items(headings)]))
        }

        return Column(bodyChildren)
    }
}
`,
    },
  },
  {
    id: "focus-clock",
    name: "Đồng hồ tập trung",
    author: "WebOS Admin",
    version: "1.1.1",
    engine: "autolang",
    entry: "main.atl",
    description: "Pomodoro đếm ngược thực bằng OsTimer, cấu hình OsPreferences, khôi phục phiên và thống kê theo ngày/tuần/tháng với OsDb",
    fsPaths: ["Documents/**"],
    multiInstance: true,
    supportsMobile: true,
    ui: {
      width: 600,
      height: 620,
      minWidth: 360,
      minHeight: 420,
    },
    files: {
      "main.atl": `// Đồng hồ tập trung — OsTimer, OsPreferences, OsDb, khôi phục phiên và thống kê ngày/tuần/tháng
@import("std/json")
@import("os/db")
@import("ui/navigation")
@import("ui/forms")
@import("ui/data")

val LOG_FILE: String = "focus-sessions.json"
val DB_COLLECTION: String = "focus_sessions"
// Giới hạn của OsDb là 2000 bản ghi mỗi bộ sưu tập.
val SESSION_LIMIT: Int = 2000
val TIMER_ID: String = "focus.tick"

enum FocusMode {
    FOCUS,
    DEEP,
    SHORT_BREAK,
    LONG_BREAK
}

fun focusModeKey(mode: FocusMode): String {
    return when (mode) {
        FocusMode.DEEP -> "deep"
        FocusMode.SHORT_BREAK -> "short"
        FocusMode.LONG_BREAK -> "long"
        else -> "focus"
    }
}

fun parseFocusModeKey(raw: String): FocusMode {
    return when (raw) {
        "deep", "Tập trung sâu", "Tập trung sâu 50p" -> FocusMode.DEEP
        "short", "Nghỉ ngắn", "Nghỉ ngắn 5p" -> FocusMode.SHORT_BREAK
        "long", "Nghỉ dài" -> FocusMode.LONG_BREAK
        else -> FocusMode.FOCUS
    }
}

fun focusModeLabel(mode: FocusMode): String {
    return when (mode) {
        FocusMode.DEEP -> "Tập trung sâu"
        FocusMode.SHORT_BREAK -> "Nghỉ ngắn"
        FocusMode.LONG_BREAK -> "Nghỉ dài"
        else -> "Tập trung"
    }
}

fun isBreakMode(mode: FocusMode): Bool {
    return when (mode) {
        FocusMode.SHORT_BREAK, FocusMode.LONG_BREAK -> true
        else -> false
    }
}

fun padTwo(n: Int): String {
    if (n < 10) { return "0" + n.toString() }
    return n.toString()
}

fun formatClock(totalSeconds: Int): String {
    val safe = if (totalSeconds < 0) 0 else totalSeconds
    val mins = safe / 60
    val secs = safe - mins * 60
    return padTwo(mins) + ":" + padTwo(secs)
}

fun formatMinutesLabel(minutes: Int): String {
    if (minutes >= 60) {
        val h = minutes / 60
        val m = minutes - h * 60
        if (m == 0) { return h.toString() + " giờ" }
        return h.toString() + " giờ " + m.toString() + " phút"
    }
    return minutes.toString() + " phút"
}

fun parsePositiveInt(raw: String, fallback: Int, minVal: Int, maxVal: Int): Int {
    val t = raw.trim()
    if (t == "") { return fallback }
    var acc: Int = 0
    var hasDigit: Bool = false
    var i: Int = 0
    while (i < t.length()) {
        val ch: Char = t[i]
        if (ch >= '0' && ch <= '9') {
            hasDigit = true
            acc = acc * 10 + (ch - '0')
            if (acc > maxVal) { return maxVal }
        } else {
            return fallback
        }
        i = i + 1
    }
    if (!hasDigit) { return fallback }
    if (acc < minVal) { return minVal }
    return acc
}

fun datePrefix(stamp: String): String {
    if (stamp.length() >= 10) {
        return stamp.substring(0, 10)
    }
    return stamp
}

fun monthPrefix(stamp: String): String {
    if (stamp.length() >= 7) {
        return stamp.substring(0, 7)
    }
    return stamp
}

fun isSameDay(stamp: String, todayDate: String): Bool {
    if (stamp.length() < 10 || todayDate.length() < 10) { return false }
    return datePrefix(stamp) == todayDate
}

fun isSameMonth(stamp: String, todayMonth: String): Bool {
    if (stamp.length() < 7 || todayMonth.length() < 7) { return false }
    return monthPrefix(stamp) == todayMonth
}

fun isWithinWeek(stamp: String): Bool {
    if (!OsTime.isValid(stamp)) { return false }
    val diff = OsTime.diffDays(stamp)
    return diff <= 0 && diff >= -6
}

class LegacyFocusSession(
    var task: String,
    var mode: String,
    var at: String
)

class FocusSession(
    var id: String,
    var task: String,
    var mode: String,
    var modeKey: String,
    var durationMinutes: Int,
    var at: String,
    var timestampMs: Int,
    var completedAuto: Bool
)

// OsDb trả về bản ghi { id, value, createdAt, updatedAt }; dữ liệu của app nằm trong value.
class FocusSessionRecord(var id: String, var value: FocusSession)

fun guessDurationMinutes(modeLabel: String): Int {
    if (modeLabel.contains("50") || modeLabel.contains("sâu")) { return 50 }
    if (modeLabel.contains("Nghỉ dài")) { return 15 }
    if (modeLabel.contains("Nghỉ") || modeLabel.contains("5p")) { return 5 }
    return 25
}

fun cloneSessions(raw: Array<FocusSession>): Array<FocusSession> {
    var out: Array<FocusSession> = []
    var i: Int = 0
    while (i < raw.size()) {
        val r = raw[i]
        out.add(FocusSession(
            r.id + "",
            r.task + "",
            r.mode + "",
            r.modeKey + "",
            r.durationMinutes,
            r.at + "",
            r.timestampMs,
            r.completedAuto
        ))
        i = i + 1
    }
    return out
}

fun sortSessionsDesc(list: Array<FocusSession>): Array<FocusSession> {
    var out = cloneSessions(list)
    var a: Int = 1
    while (a < out.size()) {
        var b: Int = a
        while (b > 0 && out[b].timestampMs > out[b - 1].timestampMs) {
            val tmp = out[b]
            out[b] = out[b - 1]
            out[b - 1] = tmp
            b = b - 1
        }
        a = a + 1
    }
    return out
}

fun saveLegacyMirror(items: Array<FocusSession>) {
    var legacy: Array<LegacyFocusSession> = []
    var i: Int = 0
    while (i < items.size() && i < 100) {
        val it = items[i]
        legacy.add(LegacyFocusSession(it.task + "", it.mode + "", it.at + ""))
        i = i + 1
    }
    val payload: String = Json.encodeToString(legacy)
    OsData.writeText(LOG_FILE, payload)
}

fun loadFromDb(): Array<FocusSession> {
    try {
        val rawJson = OsDb.list(DB_COLLECTION)
        if (rawJson == "" || rawJson == "[]") { return [] }
        val raw = Json.decodeArrayFromString<FocusSessionRecord>(rawJson)
        var out: Array<FocusSession> = []
        // OsDb.list xếp cũ trước mới sau; đọc ngược để gần đúng thứ tự cần hiện.
        var i: Int = raw.size() - 1
        while (i >= 0) {
            val rec = raw[i]
            val r = rec.value
            val sid = r.id + ""
            val stask = r.task + ""
            val smode = r.mode + ""
            val smkey = r.modeKey + ""
            val sat = r.at + ""
            if (sid != "") {
                out.add(FocusSession(
                    sid,
                    if (stask != "") stask else "Phiên tập trung",
                    smode,
                    if (smkey != "") smkey else focusModeKey(parseFocusModeKey(smode)),
                    if (r.durationMinutes > 0) r.durationMinutes else guessDurationMinutes(smode),
                    sat,
                    r.timestampMs,
                    r.completedAuto
                ))
            }
            i = i - 1
        }
        return sortSessionsDesc(out)
    } catch (e) {
        return []
    }
}

fun migrateLegacyJsonIfNeeded(): Array<FocusSession> {
    val dbCount = OsDb.count(DB_COLLECTION)
    if (dbCount > 0) {
        return loadFromDb()
    }
    if (!OsData.exists(LOG_FILE)) {
        return []
    }
    try {
        val rawText = OsData.readText(LOG_FILE)
        if (rawText == "" || rawText == "[]") { return [] }
        val raw = Json.decodeArrayFromString<LegacyFocusSession>(rawText)
        var out: Array<FocusSession> = []
        val baseMs = OsTime.now()
        var i: Int = 0
        while (i < raw.size()) {
            val r = raw[i]
            val stask = r.task + ""
            val smode = r.mode + ""
            val sat = r.at + ""
            val sid = "legacy-" + i.toString() + "-" + (baseMs - i).toString()
            val mKey = focusModeKey(parseFocusModeKey(smode))
            val dur = guessDurationMinutes(smode)
            val entry = FocusSession(sid, stask, smode, mKey, dur, sat, baseMs - i * 1000, false)
            val entryJson: String = Json.encodeToString(entry)
            OsDb.put(DB_COLLECTION, sid, entryJson)
            out.add(entry)
            i = i + 1
        }
        return sortSessionsDesc(out)
    } catch (e) {
        return []
    }
}

class FocusClockApp extends Application {
    var activeTab: String = rememberSaveable("activeTab", "tab.timer")
    var mode: FocusMode = FocusMode.FOCUS
    var taskName: String = "Hoàn thành mục tiêu hôm nay"
    var focusMinutes: Int = 25
    var deepMinutes: Int = 50
    var shortBreakMinutes: Int = 5
    var longBreakMinutes: Int = 15
    var dailyTarget: Int = 4
    var autoSwitchMode: Bool = true
    var notifyOnComplete: Bool = true

    var totalSeconds: Int = 1500
    var remainingSeconds: Int = 1500
    var running: Bool = false
    var paused: Bool = false
    var endAtMs: Int = 0
    var focusStreak: Int = 0

    var sessions: Array<FocusSession> = []
    var historyFilter: String = rememberSaveable("historyFilter", "")
    var historyModeFilter: String = rememberSaveable("historyModeFilter", "Tất cả")

    constructor() {
        super()
        this.loadPreferences()
        this.sessions = migrateLegacyJsonIfNeeded()
        this.restoreSessionState()
    }

    fun loadPreferences() {
        this.focusMinutes = OsPreferences.getInt("dur_focus", 25)
        this.deepMinutes = OsPreferences.getInt("dur_deep", 50)
        this.shortBreakMinutes = OsPreferences.getInt("dur_short", 5)
        this.longBreakMinutes = OsPreferences.getInt("dur_long", 15)
        this.dailyTarget = OsPreferences.getInt("daily_target", 4)
        this.autoSwitchMode = OsPreferences.getBool("auto_switch", true)
        this.notifyOnComplete = OsPreferences.getBool("notify_done", true)
        if (this.focusMinutes < 1) { this.focusMinutes = 25 }
        if (this.deepMinutes < 1) { this.deepMinutes = 50 }
        if (this.shortBreakMinutes < 1) { this.shortBreakMinutes = 5 }
        if (this.longBreakMinutes < 1) { this.longBreakMinutes = 15 }
        if (this.dailyTarget < 1) { this.dailyTarget = 4 }
    }

    fun durationForMode(m: FocusMode): Int {
        return when (m) {
            FocusMode.DEEP -> this.deepMinutes
            FocusMode.SHORT_BREAK -> this.shortBreakMinutes
            FocusMode.LONG_BREAK -> this.longBreakMinutes
            else -> this.focusMinutes
        }
    }

    fun persistRuntimeState() {
        OsState.set("mode", focusModeKey(this.mode))
        OsState.set("task", this.taskName)
        OsState.set("total_sec", this.totalSeconds.toString())
        OsState.set("remaining_sec", this.remainingSeconds.toString())
        OsState.set("running", if (this.running) "1" else "0")
        OsState.set("paused", if (this.paused) "1" else "0")
        OsState.set("end_at_ms", this.endAtMs.toString())
        OsState.set("streak", this.focusStreak.toString())
    }

    fun restoreSessionState() {
        val savedMode = OsState.get("mode", "focus")
        this.mode = parseFocusModeKey(savedMode)
        this.taskName = OsState.get("task", "Hoàn thành mục tiêu hôm nay")
        val defaultSecs = this.durationForMode(this.mode) * 60
        val savedTotal = parsePositiveInt(OsState.get("total_sec", ""), defaultSecs, 60, 10800)
        val savedRem = parsePositiveInt(OsState.get("remaining_sec", ""), savedTotal, 0, 10800)
        val savedStreak = parsePositiveInt(OsState.get("streak", "0"), 0, 0, 999)
        this.totalSeconds = savedTotal
        this.focusStreak = savedStreak
        val wasRunning = OsState.get("running", "0") == "1"
        val wasPaused = OsState.get("paused", "0") == "1"
        val savedEndStr = OsState.get("end_at_ms", "0")
        val savedEndMs = if (savedEndStr != "") savedEndStr.toInt() else 0

        if (wasRunning && savedEndMs > 0) {
            val nowMs = OsTime.now()
            val diffSec = (savedEndMs - nowMs) / 1000
            if (diffSec <= 0) {
                this.endAtMs = 0
                this.running = false
                this.paused = false
                this.remainingSeconds = 0
                this.handleSessionComplete(true)
            } else {
                this.endAtMs = savedEndMs
                this.running = true
                this.paused = false
                this.remainingSeconds = diffSec
                OsTimer.setInterval(TIMER_ID, 1000)
            }
        } else if (wasPaused && savedRem > 0) {
            this.running = false
            this.paused = true
            this.remainingSeconds = savedRem
            this.endAtMs = 0
        } else {
            this.running = false
            this.paused = false
            this.totalSeconds = defaultSecs
            this.remainingSeconds = defaultSecs
            this.endAtMs = 0
        }
    }

    fun startOrResume() {
        if (this.running) { return }
        if (this.remainingSeconds <= 0) {
            this.totalSeconds = this.durationForMode(this.mode) * 60
            this.remainingSeconds = this.totalSeconds
        }
        this.running = true
        this.paused = false
        this.endAtMs = OsTime.now() + this.remainingSeconds * 1000
        OsTimer.setInterval(TIMER_ID, 1000)
        this.persistRuntimeState()
    }

    fun pauseTimer() {
        if (!this.running) { return }
        val nowMs = OsTime.now()
        if (this.endAtMs > nowMs) {
            this.remainingSeconds = (this.endAtMs - nowMs) / 1000
        }
        this.running = false
        this.paused = true
        this.endAtMs = 0
        OsTimer.cancel(TIMER_ID)
        this.persistRuntimeState()
    }

    fun resetTimer() {
        OsTimer.cancel(TIMER_ID)
        this.running = false
        this.paused = false
        this.endAtMs = 0
        this.totalSeconds = this.durationForMode(this.mode) * 60
        this.remainingSeconds = this.totalSeconds
        this.persistRuntimeState()
    }

    fun switchMode(nextMode: FocusMode) {
        OsTimer.cancel(TIMER_ID)
        this.mode = nextMode
        this.running = false
        this.paused = false
        this.endAtMs = 0
        this.totalSeconds = this.durationForMode(nextMode) * 60
        this.remainingSeconds = this.totalSeconds
        this.persistRuntimeState()
    }

    fun recordCompletedSession(autoCompleted: Bool) {
        val title = if (this.taskName.trim() != "") this.taskName.trim() else "Phiên tập trung"
        val nowMs = OsTime.now()
        val mKey = focusModeKey(this.mode)
        val mLabel = focusModeLabel(this.mode)
        val durMins = this.durationForMode(this.mode)
        val sid = "fs-" + nowMs.toString() + "-" + this.sessions.size().toString()
        val entry = FocusSession(sid, title, mLabel, mKey, durMins, OsTime.local(), nowMs, autoCompleted)
        val entryJson: String = Json.encodeToString(entry)
        if (OsDb.count(DB_COLLECTION) >= SESSION_LIMIT && this.sessions.size() > 0) {
            val oldest = this.sessions[this.sessions.size() - 1]
            val oldestId = oldest.id + ""
            OsDb.remove(DB_COLLECTION, oldestId)
        }
        OsDb.put(DB_COLLECTION, sid, entryJson)

        var nextList: Array<FocusSession> = [entry]
        val prev = this.sessions
        var i: Int = 0
        while (i < prev.size()) {
            val p = prev[i]
            nextList.add(FocusSession(
                p.id + "",
                p.task + "",
                p.mode + "",
                p.modeKey + "",
                p.durationMinutes,
                p.at + "",
                p.timestampMs,
                p.completedAuto
            ))
            i = i + 1
        }
        this.sessions = nextList
        saveLegacyMirror(nextList)
    }

    fun handleSessionComplete(autoCompleted: Bool) {
        OsTimer.cancel(TIMER_ID)
        val finishedMode = this.mode
        this.running = false
        this.paused = false
        this.endAtMs = 0
        this.recordCompletedSession(autoCompleted)

        if (!isBreakMode(finishedMode)) {
            this.focusStreak = this.focusStreak + 1
        }

        if (this.notifyOnComplete) {
            val msg = if (isBreakMode(finishedMode)) {
                "Đã hết giờ nghỉ. Sẵn sàng quay lại tập trung."
            } else {
                "Đã hoàn thành phiên " + focusModeLabel(finishedMode) + " (" + this.durationForMode(finishedMode).toString() + " phút)."
            }
            Os.notify(msg, Tone.INFO)
            OsUi.toast(msg, Tone.INFO)
        }

        if (this.autoSwitchMode) {
            val nextMode = if (isBreakMode(finishedMode)) {
                FocusMode.FOCUS
            } else if (this.focusStreak > 0 && this.focusStreak % 4 == 0) {
                FocusMode.LONG_BREAK
            } else {
                FocusMode.SHORT_BREAK
            }
            this.mode = nextMode
        }
        this.totalSeconds = this.durationForMode(this.mode) * 60
        this.remainingSeconds = this.totalSeconds
        this.persistRuntimeState()
    }

    @override
    fun onTimer(id: String) {
        if (id != TIMER_ID || !this.running) { return }
        val nowMs = OsTime.now()
        val leftSec = if (this.endAtMs > 0) {
            (this.endAtMs - nowMs) / 1000
        } else {
            this.remainingSeconds - 1
        }
        if (leftSec <= 0) {
            this.remainingSeconds = 0
            this.handleSessionComplete(true)
        } else {
            this.remainingSeconds = leftSec
            OsState.set("remaining_sec", leftSec.toString())
        }
    }

    @override
    fun onClose() {
        this.persistRuntimeState()
    }

    fun deleteSessionById(targetId: String) {
        OsDb.remove(DB_COLLECTION, targetId)
        var nextList: Array<FocusSession> = []
        val prev = this.sessions
        var i: Int = 0
        while (i < prev.size()) {
            val p = prev[i]
            val pid = p.id + ""
            if (pid != targetId) {
                nextList.add(FocusSession(
                    pid,
                    p.task + "",
                    p.mode + "",
                    p.modeKey + "",
                    p.durationMinutes,
                    p.at + "",
                    p.timestampMs,
                    p.completedAuto
                ))
            }
            i = i + 1
        }
        this.sessions = nextList
        saveLegacyMirror(nextList)
    }

    fun clearAllSessions() {
        OsDb.clear(DB_COLLECTION)
        this.sessions = []
        saveLegacyMirror([])
        Os.notify("Đã xóa lịch sử phiên tập trung", Tone.INFO)
    }

    // Mỗi sự kiện tạo lại đối tượng ứng dụng, nên lưu ngay khi người dùng sửa.
    fun savePreferences() {
        OsPreferences.setInt("dur_focus", this.focusMinutes)
        OsPreferences.setInt("dur_deep", this.deepMinutes)
        OsPreferences.setInt("dur_short", this.shortBreakMinutes)
        OsPreferences.setInt("dur_long", this.longBreakMinutes)
        OsPreferences.setInt("daily_target", this.dailyTarget)
        OsPreferences.setBool("auto_switch", this.autoSwitchMode)
        OsPreferences.setBool("notify_done", this.notifyOnComplete)
        if (!this.running && !this.paused) {
            this.totalSeconds = this.durationForMode(this.mode) * 60
            this.remainingSeconds = this.totalSeconds
            this.persistRuntimeState()
        }
    }

    fun buildTimerView(todaySessions: Int, todayMinutes: Int): Widget {
        val modeLabel = focusModeLabel(this.mode)
        val statusLabel = if (this.running) {
            "Đang đếm ngược"
        } else if (this.paused) {
            "Đang tạm dừng"
        } else {
            "Sẵn sàng"
        }
        val statusTone = if (this.running) {
            Tone.INFO
        } else if (this.paused) {
            Tone.WARN
        } else {
            Tone.INFO
        }
        val safeTotal = if (this.totalSeconds > 0) this.totalSeconds else 1
        val elapsed = safeTotal - this.remainingSeconds
        var timerPct = (elapsed * 100) / safeTotal
        if (timerPct < 0) { timerPct = 0 }
        if (timerPct > 100) { timerPct = 100 }

        var goalPct = (todaySessions * 100) / this.dailyTarget
        if (goalPct > 100) { goalPct = 100 }

        val mainAction: Widget = if (this.running) {
            Button(
                label = "Tạm dừng",
                tone = ButtonTone.PRIMARY,
                modifier = Modifier(fill = 1),
                id = "focus.pause",
                onClick = { this.pauseTimer() }
            )
        } else {
            Button(
                label = if (this.paused) "Tiếp tục" else "Bắt đầu",
                tone = ButtonTone.PRIMARY,
                modifier = Modifier(fill = 1),
                id = "focus.start",
                onClick = { this.startOrResume() }
            )
        }

        return Column([
            Card("Phiên hiện tại", [
                Row([
                    Badge(modeLabel, if (isBreakMode(this.mode)) Tone.INFO else Tone.WARN),
                    Badge(statusLabel, statusTone),
                    Badge(todaySessions.toString() + " phiên hôm nay", if (todaySessions >= this.dailyTarget) Tone.INFO else Tone.WARN)
                ], gap = 8),
                Select(
                    label = "Chế độ",
                    value = modeLabel,
                    options = ["Tập trung", "Tập trung sâu", "Nghỉ ngắn", "Nghỉ dài"],
                    id = "focus.mode",
                    onChange = { next -> this.switchMode(parseFocusModeKey(next)) }
                ),
                Input(
                    label = "Mục tiêu phiên",
                    value = this.taskName,
                    placeholder = "Nhập công việc đang làm...",
                    id = "focus.task",
                    onChange = { next ->
                        this.taskName = next
                        OsState.set("task", next)
                    }
                ),
                Panel([
                    Column([
                        Heading(formatClock(this.remainingSeconds)),
                        Muted("Thời lượng: " + this.durationForMode(this.mode).toString() + " phút · Đã trôi qua " + timerPct.toString() + "%"),
                        ProgressPercent(timerPct)
                    ], gap = 6)
                ]),
                Row([
                    mainAction,
                    Button(
                        label = "Đặt lại",
                        tone = ButtonTone.GHOST,
                        id = "focus.reset",
                        onClick = { this.resetTimer() }
                    ),
                    Button(
                        label = "Chuyển chế độ",
                        tone = ButtonTone.GHOST,
                        id = "focus.next",
                        onClick = {
                            val next = if (isBreakMode(this.mode)) FocusMode.FOCUS else FocusMode.SHORT_BREAK
                            this.switchMode(next)
                        }
                    )
                ], gap = 8),
                Row([
                    Button(
                        label = "Hoàn thành phiên",
                        tone = ButtonTone.GHOST,
                        modifier = Modifier(fill = 1),
                        id = "focus.complete",
                        onClick = { this.handleSessionComplete(false) }
                    )
                ], gap = 8)
            ]),
            Card("Tiến độ hôm nay", [
                Row([
                    Stat("Phiên tập trung", todaySessions.toString() + " / " + this.dailyTarget.toString(), "Mục tiêu ngày", Tone.INFO, Modifier(fill = 1)),
                    Stat("Thời gian", formatMinutesLabel(todayMinutes), "Chuỗi hiện tại: " + this.focusStreak.toString(), Tone.INFO, Modifier(fill = 1))
                ], gap = 8),
                ProgressPercent(goalPct)
            ])
        ], gap = 10)
    }

    fun buildStatsView(
        todayCount: Int,
        todayMins: Int,
        weekCount: Int,
        weekMins: Int,
        monthCount: Int,
        monthMins: Int,
        totalFocusCount: Int,
        totalBreakCount: Int
    ): Widget {
        val list = this.sessions
        var rows: String[] = []
        var i: Int = 0
        while (i < list.size() && i < 10) {
            val s = list[i]
            val stask = s.task + ""
            val smode = s.mode + ""
            val sdur = s.durationMinutes.toString() + " phút"
            val sat = s.at + ""
            rows.add(Cells([stask, smode, sdur, sat]))
            i = i + 1
        }
        val recentContent: Widget = if (rows.size() > 0) {
            Table("", ["Công việc", "Chế độ", "Thời lượng", "Thời điểm"], rows)
        } else {
            Muted("Chưa có dữ liệu thống kê.")
        }

        return Column([
            Grid(3, [
                Stat("Hôm nay", formatMinutesLabel(todayMins), todayCount.toString() + " phiên", Tone.INFO),
                Stat("7 ngày qua", formatMinutesLabel(weekMins), weekCount.toString() + " phiên", Tone.INFO),
                Stat("Tháng này", formatMinutesLabel(monthMins), monthCount.toString() + " phiên", Tone.INFO)
            ], gap = 8),
            Grid(2, [
                Stat("Tổng phiên tập trung", totalFocusCount.toString(), "Lưu trong cơ sở dữ liệu ứng dụng", Tone.INFO),
                Stat("Tổng phiên nghỉ", totalBreakCount.toString(), "Tự động chuyển khi bật cấu hình", Tone.INFO)
            ], gap = 8),
            Card("10 phiên gần nhất", [recentContent])
        ], gap = 10)
    }

    fun buildHistoryView(): Widget {
        val q = this.historyFilter.trim().toLowerCase()
        val mFilter = this.historyModeFilter
        val list = this.sessions
        var rows: String[] = []
        var filteredIds: String[] = []
        var i: Int = 0
        while (i < list.size()) {
            val s = list[i]
            val sid = s.id + ""
            val stask = s.task + ""
            val smode = s.mode + ""
            val sat = s.at + ""
            val sdur = s.durationMinutes.toString() + " phút"
            val src = if (s.completedAuto) "Tự động" else "Thủ công"
            val matchText = q == "" || stask.toLowerCase().contains(q) || smode.toLowerCase().contains(q) || sat.contains(q)
            val matchMode = mFilter == "Tất cả" || smode == mFilter
            if (matchText && matchMode) {
                rows.add(Cells([stask, smode, sdur, src, sat]))
                filteredIds.add(sid)
            }
            i = i + 1
        }

        val tableWidget: Widget = if (rows.size() > 0) {
            LazyTable(
                caption = "Tổng cộng " + rows.size().toString() + " phiên",
                columns = ["Công việc", "Chế độ", "Thời lượng", "Ghi nhận", "Thời điểm"],
                rows = rows,
                pageSize = 15,
                height = 300,
                searchable = false,
                id = "focus.history.table"
            )
        } else {
            Muted("Không có phiên nào phù hợp bộ lọc.")
        }

        val deleteLastBtn: Widget = if (filteredIds.size() > 0) {
            val firstId = filteredIds[0]
            Button(
                label = "Xóa phiên mới nhất",
                tone = ButtonTone.GHOST,
                id = "focus.deleteLatest",
                onClick = { this.deleteSessionById(firstId) }
            )
        } else {
            Spacer()
        }

        return Column([
            Card("Lịch sử phiên", [
                Row([
                    Input(
                        label = "Tìm kiếm",
                        value = this.historyFilter,
                        placeholder = "Tên công việc hoặc ngày...",
                        modifier = Modifier(fill = 1),
                        id = "focus.history.search",
                        onChange = { next -> this.historyFilter = next }
                    ),
                    Select(
                        label = "Lọc chế độ",
                        value = this.historyModeFilter,
                        options = ["Tất cả", "Tập trung", "Tập trung sâu", "Nghỉ ngắn", "Nghỉ dài"],
                        id = "focus.history.mode",
                        onChange = { next -> this.historyModeFilter = next }
                    )
                ], gap = 8),
                tableWidget,
                Row([
                    deleteLastBtn,
                    Spacer(Modifier(fill = 1)),
                    Button(
                        label = "Xóa nhật ký",
                        tone = ButtonTone.GHOST,
                        id = "focus.clear",
                        onClick = { this.clearAllSessions() }
                    )
                ], gap = 8)
            ])
        ], gap = 10)
    }

    fun buildSettingsView(): Widget {
        return Column([
            Card("Cấu hình thời lượng (phút)", [
                Grid(2, [
                    NumberInput(
                        label = "Tập trung",
                        value = this.focusMinutes.toString(),
                        min = 1.0,
                        max = 180.0,
                        step = 1.0,
                        id = "cfg.focus",
                        onChange = { v ->
                            this.focusMinutes = parsePositiveInt(v, this.focusMinutes, 1, 180)
                            this.savePreferences()
                        }
                    ),
                    NumberInput(
                        label = "Tập trung sâu",
                        value = this.deepMinutes.toString(),
                        min = 1.0,
                        max = 180.0,
                        step = 1.0,
                        id = "cfg.deep",
                        onChange = { v ->
                            this.deepMinutes = parsePositiveInt(v, this.deepMinutes, 1, 180)
                            this.savePreferences()
                        }
                    ),
                    NumberInput(
                        label = "Nghỉ ngắn",
                        value = this.shortBreakMinutes.toString(),
                        min = 1.0,
                        max = 60.0,
                        step = 1.0,
                        id = "cfg.short",
                        onChange = { v ->
                            this.shortBreakMinutes = parsePositiveInt(v, this.shortBreakMinutes, 1, 60)
                            this.savePreferences()
                        }
                    ),
                    NumberInput(
                        label = "Nghỉ dài",
                        value = this.longBreakMinutes.toString(),
                        min = 1.0,
                        max = 90.0,
                        step = 1.0,
                        id = "cfg.long",
                        onChange = { v ->
                            this.longBreakMinutes = parsePositiveInt(v, this.longBreakMinutes, 1, 90)
                            this.savePreferences()
                        }
                    )
                ], gap = 8),
                NumberInput(
                    label = "Mục tiêu phiên mỗi ngày",
                    value = this.dailyTarget.toString(),
                    min = 1.0,
                    max = 24.0,
                    step = 1.0,
                    id = "cfg.target",
                    onChange = { v ->
                            this.dailyTarget = parsePositiveInt(v, this.dailyTarget, 1, 24)
                            this.savePreferences()
                        }
                ),
                Switch(
                    label = "Tự động chuyển giữa tập trung và nghỉ khi hết giờ",
                    checked = this.autoSwitchMode,
                    id = "cfg.autoSwitch",
                    onChange = { checked ->
                        this.autoSwitchMode = checked
                        this.savePreferences()
                    }
                ),
                Switch(
                    label = "Gửi thông báo hệ thống khi hết giờ",
                    checked = this.notifyOnComplete,
                    id = "cfg.notify",
                    onChange = { checked ->
                        this.notifyOnComplete = checked
                        this.savePreferences()
                    }
                ),
                Muted("Thay đổi được lưu ngay. Phiên đang chạy giữ thời lượng cũ."),
                Row([
                    Button(
                        label = "Khôi phục mặc định",
                        tone = ButtonTone.GHOST,
                        id = "cfg.defaults",
                        onClick = {
                            this.focusMinutes = 25
                            this.deepMinutes = 50
                            this.shortBreakMinutes = 5
                            this.longBreakMinutes = 15
                            this.dailyTarget = 4
                            this.autoSwitchMode = true
                            this.notifyOnComplete = true
                            this.savePreferences()
                            OsUi.toast("Đã khôi phục cấu hình mặc định", Tone.INFO)
                        }
                    )
                ], gap = 8)
            ])
        ], gap = 10)
    }

    @override
    fun onBuild(): Widget {
        val today = datePrefix(OsTime.local())
        val thisMonth = monthPrefix(OsTime.local())
        val list = this.sessions
        var todayCount: Int = 0
        var todayMins: Int = 0
        var weekCount: Int = 0
        var weekMins: Int = 0
        var monthCount: Int = 0
        var monthMins: Int = 0
        var totalFocusCount: Int = 0
        var totalBreakCount: Int = 0

        var i: Int = 0
        while (i < list.size()) {
            val s = list[i]
            val sat = s.at + ""
            val smkey = s.modeKey + ""
            val dur = s.durationMinutes
            val isBreak = smkey == "short" || smkey == "long"
            if (isBreak) {
                totalBreakCount = totalBreakCount + 1
            } else {
                totalFocusCount = totalFocusCount + 1
                if (isSameDay(sat, today)) {
                    todayCount = todayCount + 1
                    todayMins = todayMins + dur
                }
                if (isWithinWeek(sat)) {
                    weekCount = weekCount + 1
                    weekMins = weekMins + dur
                }
                if (isSameMonth(sat, thisMonth)) {
                    monthCount = monthCount + 1
                    monthMins = monthMins + dur
                }
            }
            i = i + 1
        }

        val content: Widget = when (this.activeTab) {
            "tab.stats" -> this.buildStatsView(todayCount, todayMins, weekCount, weekMins, monthCount, monthMins, totalFocusCount, totalBreakCount)
            "tab.history" -> this.buildHistoryView()
            "tab.settings" -> this.buildSettingsView()
            else -> this.buildTimerView(todayCount, todayMins)
        }

        return Column([
            Title("Đồng hồ tập trung"),
            Tabs(
                tabs = [
                    Tab("tab.timer", "Đồng hồ"),
                    Tab("tab.stats", "Thống kê"),
                    Tab("tab.history", "Lịch sử"),
                    Tab("tab.settings", "Cấu hình")
                ],
                active = this.activeTab,
                content = content,
                id = "focus.tabs",
                onSelect = { tabId -> this.activeTab = tabId }
            )
        ], gap = 10)
    }
}
`,
    },
  },
  {
    id: "todo-project",
    name: "Todo Nhanh (JS · Application)",
    engine: "quickjs",
    entry: "main.js",
    description: "Ứng dụng JS chuẩn dùng class App extends Application và tách mô-đun trong lib/",
    fsPaths: ["Documents/**"],
    multiInstance: true,
    files: {
      "main.js": `// Điểm khởi chạy mặc định — hệ điều hành tự khởi tạo và gắn sự kiện trực tiếp lên widget
const storage = require("./lib/storage");
const { buildTodoTree } = require("./lib/ui");

class TodoApp extends Application {
  onCreate() {
    this.items = storage.loadItems();
    this.draft = os.state.get("draft");
  }

  onBuild() {
    const items = storage.loadItems();
    const draft = os.state.get("draft");
    return buildTodoTree(items, draft, {
      onDraftChange: (v) => os.state.set("draft", v),
      onAdd: () => {
        if (!draft.trim()) return;
        const next = [{ text: draft.trim(), done: false }, ...items];
        storage.saveItems(next);
        os.state.set("draft", "");
        os.notify("Đã thêm công việc mới");
      },
      onToggle: (idx) => {
        if (!items[idx]) return;
        items[idx].done = !items[idx].done;
        storage.saveItems(items);
      },
      onClearDone: () => {
        storage.saveItems(items.filter((item) => !item.done));
      },
    });
  }
}
`,
      "lib/storage.js": `const TARGET_FILE = "Documents/todos.json";

exports.loadItems = function () {
  return os.fs.readJson(TARGET_FILE, []);
};

exports.saveItems = function (items) {
  os.fs.writeJson(TARGET_FILE, items, true);
};
`,
      "lib/ui.js": `exports.buildTodoTree = function (items, draft, actions) {
  const doneCount = items.filter((item) => item.done).length;
  const rows = items.map((item, idx) =>
    Row([
      Button({
        label: item.done ? "Đã xong" : "Chưa xong",
        tone: item.done ? "ghost" : "primary",
        onClick: () => actions.onToggle(idx),
      }),
      Text(item.text, Modifier(-1, 1)),
    ]),
  );

  return Column([
    Title("Todo Dự án"),
    Row([
      Stat("Tổng việc", String(items.length), "Lưu tại ~/Documents/todos.json", "info", Modifier(-1, 1)),
      Stat("Hoàn thành", String(doneCount), "Widget tự quản lý sự kiện", "info", Modifier(-1, 1)),
    ]),
    Row([
      Input({
        label: "Việc cần làm",
        value: draft,
        placeholder: "Nhập nội dung...",
        modifier: Modifier(-1, 1),
        onChange: actions.onDraftChange,
      }),
      Button({ label: "Thêm", tone: "primary", onClick: actions.onAdd }),
    ]),
    Card("Danh sách công việc", rows.length > 0 ? rows : [Muted("Chưa có công việc nào.")]),
    Row([Button({ label: "Dọn mục đã xong", tone: "ghost", onClick: actions.onClearDone })]),
  ]);
};
`,
    },
  },
  {
    id: "autolang-project",
    name: "Ghi chú Autolang (Application)",
    engine: "autolang",
    entry: "main.atl",
    description: "Dự án Autolang dùng class App extends Application, @import(...) và tự khởi chạy App()",
    fsPaths: ["Documents/**"],
    multiInstance: true,
    files: {
      "main.atl": `// Điểm khởi chạy chuẩn — gắn trực tiếp onChange / onClick lên từng widget
@import("lib/storage")

class NoteApp extends Application {
    var noteFile: String = "studio-note.txt"
    var content: String = ""

    constructor() {
        super()
        this.content = OsState.get("content")
    }

    @override
    fun onCreate() {
        if (this.content == "") {
            this.content = loadNoteText(this.noteFile)
            OsState.set("content", this.content)
        }
    }

    @override
    fun onBuild(): Widget {
        return Column([
            Title("Ghi chú Dự án Autolang"),
            Muted("Lưu riêng trong AppData/" + this.noteFile),
            TextArea(
                label = "Nội dung",
                value = this.content,
                rows = 10,
                placeholder = "Nhập ghi chú...",
                onChange = { next ->
                    this.content = next
                    OsState.set("content", next)
                    saveNoteText(this.noteFile, next)
                }
            ),
            Row([
                Button(label = "Lưu ngay", modifier = Modifier(fill = 1), onClick = {
                    saveNoteText(this.noteFile, this.content)
                    Os.notify("Đã lưu ghi chú vào AppData/" + this.noteFile)
                })
            ])
        ])
    }
}
`,
      "lib/storage.atl": `fun loadNoteText(path: String): String {
    if (OsData.exists(path)) {
        return OsData.readText(path)
    }
    return ""
}

fun saveNoteText(path: String, text: String) {
    OsData.writeText(path, text)
}
`,
    },
  },
  {
    id: "file-viewer-quickjs",
    name: "Trình xem tệp (Mở bằng...)",
    engine: "quickjs",
    entry: "main.js",
    description: "Ứng dụng hỗ trợ Mở bằng... cho .txt / .md / .json kèm đọc tệp ở lib/reader.js",
    fsPaths: ["**"],
    multiInstance: true,
    fileAssociations: [
      {
        extensions: ["txt", "md", "json"],
        label: "Xem nhanh nội dung tệp",
        role: "viewer",
      },
    ],
    files: {
      "main.js": `const { inspectFile } = require("./lib/reader");

class FileViewerApp extends Application {
  onCreate() {
    const launchFile = os.app.launchFile();
    if (launchFile) {
      os.state.set("file", launchFile);
    } else if (!os.state.get("file")) {
      os.state.set("file", "README.md");
    }
  }

  onBuild() {
    const currentFile = os.app.launchFile() || os.state.get("file") || "README.md";
    const summary = inspectFile(currentFile);
    return Column([
      Title("Trình xem tệp"),
      Row([
        Stat("Số dòng", String(summary.lines), currentFile, "info", Modifier(-1, 1)),
        Stat("Số ký tự", String(summary.length), summary.ok ? "Sẵn sàng" : "Lỗi đọc", summary.ok ? "info" : "warn", Modifier(-1, 1)),
      ]),
      Input({
        label: "Đường dẫn trong ~/",
        value: currentFile,
        placeholder: "Documents/...",
        modifier: Modifier(-1, 1),
        onChange: (next) => os.state.set("file", next),
      }),
      Card("Nội dung tệp", [Code(summary.content)]),
    ]);
  }
}
`,
      "lib/reader.js": `exports.inspectFile = function (path) {
  try {
    const content = os.fs.readText(path);
    return {
      ok: true,
      content,
      lines: content ? content.split("\\n").length : 0,
      length: content.length,
    };
  } catch (err) {
    return {
      ok: false,
      content: "Không đọc được tệp: " + path,
      lines: 0,
      length: 0,
    };
  }
};
`,
    },
  },
  {
    id: "api-viewer",
    name: "Mạng & Môi trường",
    engine: "quickjs",
    entry: "main.js",
    description: "Kiểm tra gọi mạng ảo và thông tin môi trường bằng os.net / os.env",
    fsPaths: ["**"],
    multiInstance: true,
    files: {
      "main.js": `class ApiViewerApp extends Application {
  onCreate() {
    if (!os.state.get("url")) {
      os.state.set("url", "https://api.demo.local/status");
    }
  }

  onBuild() {
    const url = os.state.get("url") || "https://api.demo.local/status";
    const response = os.state.getJson("response", null);
    const env = os.env.info();
    return Column([
      Title("Kiểm tra API & Môi trường"),
      Row([
        Input({
          label: "Địa chỉ ảo",
          value: url,
          placeholder: "https://api.demo.local/status",
          modifier: Modifier(-1, 1),
          onChange: (next) => os.state.set("url", next),
        }),
        Button({
          label: "Gửi yêu cầu",
          tone: "primary",
          onClick: () => {
            os.state.setJson("response", os.net.get(url));
            os.notify("Đã nhận phản hồi từ mạng ảo");
          },
        }),
      ]),
      Card("Kết quả", [
        response ? Code(os.json.stringify(response, true)) : Muted("Nhấn Gửi yêu cầu để kiểm tra."),
      ]),
      Card("Hồ sơ môi trường ảo", [
        Code(os.json.stringify(env, true)),
      ]),
    ]);
  }
}
`,
    },
  },
];

export const SDK_SNIPPETS: ReadonlyArray<{ group: string; items: ReadonlyArray<{ name: string; desc: string }> }> = [
  {
    group: "Quản lý dự án & Nhiều mô-đun",
    items: [
      {
        name: 'Button("Lưu") { ... }, Input("Tên", value) { v -> ... }, TextArea(...)',
        desc: "Gắn trực tiếp onClick, onChange, onSelect, onRightClick ngay trên widget — hệ thống tự cấp mã ngầm",
      },
      {
        name: "class TenApp extends Application { onCreate(), onOpenFile(path), onFocus(), onBlur(), onFileChanged(path), onClose(), onEvent(...), onResize(w, h), onBuild(): Widget }",
        desc: "Chuẩn hóa vòng đời ứng dụng cho cả Autolang và JavaScript; hỗ trợ rememberSaveable cho kiểu cơ bản, mảng và đối tượng JSON",
      },
      {
        name: '@import("lib/ten-mo-dun") (Autolang)',
        desc: "Nạp hàm, lớp và hằng số từ tệp lib/ten-mo-dun.atl cùng dự án",
      },
      {
        name: 'const mod = require("./lib/ten-mo-dun") (QuickJS)',
        desc: "Nạp tệp .js hoặc .json nằm trong cùng thư mục dự án (đã cách ly an toàn)",
      },
      {
        name: "manifest.json: entry (mặc định main.atl / main.js), multiInstance, fileAssociations",
        desc: "Tự chọn main.atl hoặc main.js nếu không ghi entry; hỗ trợ mở nhiều cửa sổ và danh sách đuôi tệp",
      },
    ],
  },
  {
    group: "Giao diện (Compose UI)",
    items: [
      { name: "Scaffold(body, topBar, bottomBar)", desc: "Khung bố cục chuẩn gồm thanh công cụ, thân chính và thanh trạng thái trả về một Widget" },
      { name: "Render(widget)", desc: "Dựng toàn bộ trang giao diện từ một Widget (Column, Scaffold, Page, Split, ...)" },
      { name: 'Title("..."), Heading("..."), Text("..."), Muted("...")', desc: "Các khối văn bản hiển thị" },
      { name: 'Row([...], gap, modifier), Column([...]), Card("Tiêu đề", [...])', desc: "Bố cục hàng, cột, thẻ" },
      { name: "Split(first, second, ratio, SplitDirection.HORIZONTAL, height)", desc: "Chia khung 2 vùng ngang/dọc (HORIZONTAL, VERTICAL) cho bố cục IDE, trình duyệt tệp" },
      { name: "Button(label, onClick, ButtonTone.PRIMARY) / Button(label, tone = ButtonTone.GHOST, onClick = ...)", desc: "Nút bấm gắn trực tiếp callback và enum ButtonTone (PRIMARY, GHOST)" },
      { name: "Badge / Stat / Alert / ListItem(..., Tone.INFO | WARN | ERROR)", desc: "Các widget trạng thái dùng enum Tone chuẩn hóa" },
      { name: "TreeNode(..., TreeNodeKind.DIR | FILE, expanded) / Image(..., ImageFit.COVER) / FilePicker(..., FilePickerMode.DIR)", desc: "Dùng enum TreeNodeKind (FILE, DIR), ImageFit (CONTAIN, COVER, FILL, NONE, SCALE_DOWN), FilePickerMode (FILE, DIR)" },
      { name: "Input / TextArea / Select / Checkbox(..., checked: Bool, onChange)", desc: "Ô nhập liệu, lựa chọn và hộp kiểm Bool gắn trực tiếp onChange" },
      { name: "Collapsible(title, children, defaultOpen: Bool)", desc: "Khối thu gọn/mở rộng theo Bool" },
      { name: "CodeEditor({ value, language, onChange }) / Tree({ nodes, onSelect, onRightClick })", desc: "Trình soạn thảo mã nguồn và cây thư mục gắn trực tiếp callback" },
      { name: "Tabs({ tabs, active, content, closable, onSelect, onClose })", desc: "Quản lý tab kèm sự kiện chọn và đóng tab trực tiếp" },
      { name: "Modal({ title, open, children, onClose })", desc: "Hộp thoại nổi gắn trực tiếp onClose" },
      { name: "LazyList({ items, onSelect, onRightClick }) / LazyTable(...) / MenuItem({ label, onSelect })", desc: "Danh sách, bảng tải từng phần và menu chuột phải gắn sự kiện trực tiếp" },
    ],
  },
  {
    group: "Hệ thống, Định dạng & Dịch vụ tĩnh (Autolang Os* · JS os.*)",
    items: [
      { name: "OsFormat.code(text, lang) / json(text) / minifyJson(text) / detect(path)", desc: "Định dạng và nhận diện ngôn ngữ (js, atl, json, html, css, md, sql)" },
      { name: "OsFs.walk(dir) / find(dir, q) / grep(dir, q) / listEntries(dir) / readText(path) / writeText(path, data)", desc: "Duyệt đệ quy, tìm tệp, tìm nội dung và đọc/ghi trong thư mục cá nhân ~/" },
      { name: "OsPath.join / dirname / basename / ext / normalize", desc: "Xử lý đường dẫn chuẩn trong cây thư mục" },
      { name: "OsText.stats(text) / findCount(text, q) / replaceAll / lines", desc: "Thống kê dòng/từ/ký tự và tìm kiếm thay thế văn bản" },
      { name: "OsData.readText / writeText / list / listEntries / remove (JS: os.data.*)", desc: "Thư mục AppData riêng tư và cô lập cho từng ứng dụng (không chung với ~/)" },
      { name: "Os.notify(msg, Tone.INFO | WARN | ERROR) / Os.log(line)", desc: "Thông báo hệ thống theo enum Tone và ghi nhật ký" },
      { name: "OsDb.put(collection, id, json) / get / list / remove / count / clear", desc: "Bộ sưu tập JSON riêng tư trong AppData (tối đa 32 KB/bản ghi)" },
      { name: "OsAuth.userId() / OsAuth.can(key)", desc: "Người dùng hiện tại và quyền chi tiết do shell cấp" },
      { name: "OsApp.open(appId, filePath) / OsApp.openWith(filePath, appId) / OsApp.launchFile()", desc: "Mở ứng dụng khác, mở tệp bằng ứng dụng mặc định/chỉ định hoặc đọc tệp truyền qua Mở bằng..." },
      { name: "OsWindow.setTitle(title) / OsWindow.setDirty(dirty)", desc: "Đổi tiêu đề cửa sổ và bật/tắt dấu hiệu thay đổi chưa lưu trên thanh tiêu đề" },
      { name: "OsDialog.openFile / saveFile / selectFolder / confirm / responded / result / confirmed", desc: "Hộp thoại mở tệp, lưu tệp, chọn thư mục và xác nhận dùng chung của hệ thống" },
      { name: "OsSearch.findInFiles(query, dir, caseSensitive) / findFiles(query, dir)", desc: "Tìm kiếm nội dung và tệp tin trong thư mục cá nhân theo quyền fs.read" },
      { name: "OsEditor.format(text, lang) / highlight(text, lang) / detect(pathOrLang)", desc: "Định dạng, tô sáng cú pháp (JSON tokens) và nhận diện ngôn ngữ mã nguồn" },
      { name: "OsUi.toast(message, Tone.INFO, durationMs)", desc: "Toast gắn nguồn ứng dụng; cần quyền notifications, thời lượng kẹp 1–20 giây" },
      { name: "OsClipboard.get() / set(text)", desc: "Bộ nhớ tạm sao chép/dán của ứng dụng" },
      { name: "OsState.get(key, fallback) / set(key, val) / remove(key) / clear()", desc: "Lưu bền vững trạng thái ứng dụng vào AppData/state.json" },
      { name: "OsTime.local() / addMinutes(str, mins) / diffMinutes(str) / isValid(str)", desc: "Đọc, cộng trừ, kiểm tra và so sánh mốc thời gian địa phương dạng YYYY-MM-DD HH:mm" },
      { name: "OsSchedule.set / enqueue(id, title, atTime, repeat, msg, TaskAction, targetUrl, payloadJson) / runNow / listJson / cancel", desc: "Đặt lịch nhắc việc hoặc đẩy tác vụ vào hàng đợi Edge Function (NOTIFY, WEBHOOK, TELEGRAM)" },
      { name: "OsNet.get(url) / post / put / patch / del / fetch(requestJson)", desc: "Gọi mạng ảo GET/POST/PUT/PATCH/DELETE theo tên miền đã khai báo trong permissions.net.allowedOrigins" },
    ],
  },
];

export function languageLabel(relPath: string): string {
  switch (extension(relPath)) {
    case "atl":
    case "al":
      return "Autolang";
    case "js":
    case "mjs":
    case "cjs":
      return "JavaScript";
    case "json":
      return "JSON";
    case "md":
    case "markdown":
      return "Markdown";
    case "css":
      return "CSS";
    case "html":
    case "htm":
      return "HTML";
    default:
      return "Plain text";
  }
}

export function validateProjectFiles(files: Record<string, string>): ProjectDiagnostic[] {
  const diagnostics: ProjectDiagnostic[] = [];
  const rawManifest = files["manifest.json"];

  if (rawManifest === undefined) {
    diagnostics.push({
      id: "manifest-missing",
      severity: "error",
      file: "manifest.json",
      message: "Thiếu tệp cấu hình manifest.json ở gốc dự án.",
    });
    return diagnostics;
  }

  let parsed: ToolManifest | null = null;
  try {
    parsed = parseManifest(JSON.parse(rawManifest), "manifest.json");
  } catch (cause) {
    diagnostics.push({
      id: "manifest-invalid",
      severity: "error",
      file: "manifest.json",
      message: cause instanceof Error ? cause.message : String(cause),
    });
    return diagnostics;
  }

  const entryRel = parsed.entry.replace(/^\/+/, "");
  if (files[entryRel] === undefined) {
    diagnostics.push({
      id: "entry-missing",
      severity: "error",
      file: "manifest.json",
      message: `Không tìm thấy tệp khởi chạy '${entryRel}' trong dự án.`,
    });
  }

  if (parsed.terminal && files[entryRel] !== undefined &&
      !/\bclass\s+[\w$]+\s+extends\s+TerminalApplication\b/.test(files[entryRel])) {
    diagnostics.push({
      id: "terminal-entry", severity: "error", file: entryRel,
      message: "Ứng dụng có terminal.commands cần một lớp kế thừa TerminalApplication trong tệp chính.",
    });
  }

  if (parsed.engine === "autolang") {
    const entrySource = files[entryRel];
    const subclassMatch = entrySource?.match(/\bclass\s+([A-Za-z_][A-Za-z0-9_]*)\s+extends\s+Application\b/);
    if (entrySource !== undefined && subclassMatch) {
      if (!/\bconstructor\s*\(/.test(entrySource)) {
        diagnostics.push({
          id: `atl-constructor-${entryRel}`,
          severity: "error",
          file: entryRel,
          message: `Lớp ${subclassMatch[1]} kế thừa Application cần khai báo constructor() { super() }.`,
        });
      }
      if (!/\bfun\s+onBuild\s*\(/.test(entrySource)) {
        diagnostics.push({
          id: `atl-onbuild-${entryRel}`,
          severity: "warn",
          file: entryRel,
          message: `Lớp ${subclassMatch[1]} nên cài đặt fun onBuild(): Widget để trả về giao diện chính.`,
        });
      }
    }
    const importRe = /@import\(\s*"([^"]+)"\s*\)/g;
    for (const [relPath, text] of Object.entries(files)) {
      if (!relPath.toLowerCase().endsWith(".atl")) continue;
      importRe.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = importRe.exec(text)) !== null) {
        const mod = match[1];
        if (
          getAutolangModule(mod) !== undefined ||
          mod === "std/json" ||
          mod === "std/math" ||
          mod === "std/regex" ||
          mod === "std/bytes" ||
          mod === "std/date" ||
          mod === "json" ||
          mod === "math" ||
          mod === "regex" ||
          mod === "bytes" ||
          mod === "date"
        ) {
          continue;
        }
        const expected = mod.endsWith(".atl") ? mod : `${mod}.atl`;
        if (files[expected] === undefined) {
          diagnostics.push({
            id: `atl-missing-${relPath}-${mod}`,
            severity: "error",
            file: relPath,
            message: `Không tìm thấy mô-đun '@import("${mod}")' (cần tệp '${expected}').`,
          });
        }
      }
    }
  } else if (parsed.engine === "quickjs") {
    const reqRe = /\brequire\(\s*["']([^"']+)["']\s*\)/g;
    for (const [relPath, text] of Object.entries(files)) {
      if (!/\.(js|mjs|cjs)$/i.test(relPath)) continue;
      reqRe.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = reqRe.exec(text)) !== null) {
        const spec = match[1].trim();
        const dir = relPath.includes("/") ? relPath.slice(0, relPath.lastIndexOf("/")) : "";
        const combined = spec.startsWith("/") ? spec.slice(1) : dir ? `${dir}/${spec}` : spec;
        const parts: string[] = [];
        for (const seg of combined.split("/")) {
          if (!seg || seg === ".") continue;
          if (seg === "..") parts.pop();
          else parts.push(seg);
        }
        const norm = parts.join("/");
        const candidates = [norm, `${norm}.js`, `${norm}.mjs`, `${norm}.cjs`, `${norm}.json`, `${norm}/index.js`];
        if (!candidates.some((c) => files[c] !== undefined)) {
          diagnostics.push({
            id: `js-missing-${relPath}-${spec}`,
            severity: "error",
            file: relPath,
            message: `Không tìm thấy mô-đun require("${spec}") trong dự án.`,
          });
        }
      }
    }
  }

  return diagnostics;
}

const REMOVED_STARTER_PREFIX = "webos:removed:";
const LEGACY_NOTEPAD_REMOVED_KEY = "webos:removed:notepad-pro";
const BUNDLED_MODULE_UPGRADES: Record<string,{path:string;hashes:string[]}> = {
  note: {path:"lib/state.atl",hashes:["637297bd823451a577a4a941bef4dc1b70282d87f0b067f73c66f2c1dd3b846b"]},
  "notepad-pro": {
    path: "lib/workspace.atl",
    hashes: [
      "ee1904aaae615077c4fed7030065be26878db45b51ad91d42dc34e4b735f9550",
      "c1fafade1ae69640fe3081be425c13707eed4347ab1f1d93eaa02fab2ceb8277",
      "6ab17fdac49b7d95c6387c64041bd526e4e0761842f4f545d6252d39ba6c6623",
    ],
  },
};

const DEFAULT_SEEDED_APPS = [
  "note",
  "calculator",
  "focus-clock",
] as const;

/**
 * Content hashes of starter apps already released. Older builds dropped the
 * install record's `templateHash` when an app was opened, so these still
 * identify an untouched copy. Add the old hash when a starter app changes.
 */
export const RELEASED_STARTER_HASHES: Record<string, readonly string[]> = {
  note: ["1e17e17ccc531e00", "20a939e538441081"],
  calculator: ["ae24e744f53a3f08", "1493a20e4b9d722a"],
  "focus-clock": ["6e6e758323906c5f", "149ce8e1ff51f1d5"],
};

export function markStarterAppRemoved(appId: string, removed: boolean): void {
  try {
    if (typeof localStorage === "undefined") return;
    const key = `${REMOVED_STARTER_PREFIX}${appId}`;
    if (removed) {
      localStorage.setItem(key, "1");
    } else {
      localStorage.removeItem(key);
      if (appId === "notepad-pro") localStorage.removeItem(LEGACY_NOTEPAD_REMOVED_KEY);
    }
  } catch {
    /* ignore private mode */
  }
}

export function isStarterAppRemoved(appId: string): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    return localStorage.getItem(`${REMOVED_STARTER_PREFIX}${appId}`) === "1";
  } catch {
    return false;
  }
}

export function markNotepadProRemoved(removed: boolean): void {
  markStarterAppRemoved("notepad-pro", removed);
}

const LEGACY_AUTOLANG_RE =
  /\b(?:os_(?:state|data|fs|notify|log|schedule|time|db|net|env|json|ui)_|os\.(?:state|data|fs|notify|log|schedule|time|db|net|env|format|path|text|app|auth|clipboard|ui)\b|ui_(?:button|render|col|row|text|clicked|changed)\b|Clicked\(|Changed\()|\btone\s*=\s*"(?:primary|ghost|info|warn|error)"|\bdirection\s*=\s*"(?:horizontal|vertical)"/;

export function hasLegacyAutolangApi(source: string, modules?: Record<string, string>): boolean {
  if (LEGACY_AUTOLANG_RE.test(source)) return true;
  if (!modules) return false;
  return Object.entries(modules).some(([rel, content]) => rel.toLowerCase().endsWith(".atl") && LEGACY_AUTOLANG_RE.test(content));
}

export async function seedStarterApp(
  appId: string,
  options: { force?: boolean } = {},
): Promise<ToolManifest | null> {
  if (!options.force && isStarterAppRemoved(appId)) {
    return null;
  }

  const starter = PROJECT_TEMPLATES.find((item) => item.id === appId);
  if (!starter) return null;

  const existing = await loadCustomApp(appId);
  const templateHash = computeStarterFilesHash(starter.files);
  const isDefaultSeeded = (DEFAULT_SEEDED_APPS as readonly string[]).includes(appId);
  const starterEntry = starter.files[starter.entry] ?? "";
  const starterUsesEdgeQueue =
    appId === "note" && starterEntry.includes("OsSchedule.enqueue")
      ? true
      : Object.values(starter.files).some((text) => text.includes("OsSchedule.enqueue"));
  const existingMissingEdgeQueue =
    appId === "note" &&
    starterUsesEdgeQueue &&
    Boolean(existing) &&
    !existing?.source.includes("OsSchedule.enqueue") &&
    !Object.values(existing?.modules ?? {}).some((text) => text.includes("OsSchedule.enqueue"));
  const existingNoteLegacyLayout =
    appId === "note" &&
    Boolean(existing) &&
    starterEntry.includes("tab.automation") &&
    !existing?.source.includes("tab.automation") &&
    (existing?.source.includes("// Lịch & Tự động hóa — viết 100% bằng Autolang chuẩn hóa") ?? false);

  const existingFiles: Record<string, string> = existing
    ? { [existing.manifest.entry]: existing.source, ...(existing.modules ?? {}) }
    : {};
  const existingUnmodifiedOutdated =
    Boolean(existing) &&
    isDefaultSeeded &&
    !options.force &&
    (() => {
      const existingHash = computeStarterFilesHash(existingFiles);
      return existingHash !== templateHash;
    })() &&
    (await listInstalls()).some(
      (rec) => rec.appId === appId && Boolean(rec.templateHash) && rec.templateHash === computeStarterFilesHash(existingFiles),
    );

  const shouldUpgradeStarter =
    Boolean(existing) &&
    isDefaultSeeded &&
    starter.engine === "autolang" &&
    (existing?.manifest.engine === "quickjs" ||
      hasLegacyAutolangApi(existing?.source ?? "", existing?.modules) ||
      existingMissingEdgeQueue ||
      existingNoteLegacyLayout ||
      existingUnmodifiedOutdated);

  // Only migrate known, unmodified bundled modules. Keep other source and app data.
  const upgrade = BUNDLED_MODULE_UPGRADES[appId];
  if (existing && !options.force && !shouldUpgradeStarter && upgrade && globalThis.crypto?.subtle) {
    const prior = existing.modules?.[upgrade.path];
    const next = starter.files[upgrade.path];
    if (prior && next && prior !== next) {
      const bytes = new TextEncoder().encode(prior.replace(/\r\n/g, "\n"));
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      const hash = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, "0")).join("");
      if (upgrade.hashes.includes(hash)) {
        const path = joinPath(joinPath(CUSTOM_APPS_DIR,appId),upgrade.path);
        if (await osFs.readText(path) === prior) await osFs.writeText(path,next);
      }
    }
  }

  if (existing && !options.force && !shouldUpgradeStarter) {
    return existing.manifest;
  }

  if (existing) {
    const dir = joinPath(CUSTOM_APPS_DIR, appId);
    if (await osFs.exists(dir)) {
      await osFs.remove(dir, { recursive: true });
    }
  }

  const manifestObj = buildProjectManifest({
    id: starter.id,
    name: starter.name,
    authorName: starter.author,
    version: starter.version,
    engine: starter.engine,
    entry: starter.entry,
    description: starter.description,
    fsPaths: starter.fsPaths,
    multiInstance: starter.multiInstance,
    supportsMobile: starter.supportsMobile ?? true,
    mode: starter.mode, terminal: starter.terminal,
    fileAssociations: starter.fileAssociations,
    ui: starter.ui,
  });

  const entryRel = manifestObj.entry;
  const entrySource = starter.files[entryRel] ?? "";
  const extra: Record<string, string> = {};
  for (const [k, v] of Object.entries(starter.files)) {
    if (k !== "manifest.json" && k !== entryRel) extra[k] = v;
  }

  markStarterAppRemoved(appId, false);
  return saveCustomApp(manifestObj, entrySource, extra, {
    templateHash,
    source: "studio-template",
  });
}

function fnvHash32(input: string, seed: number): string {
  let h = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

function computeStarterFilesHash(files: Record<string, string>): string {
  const canonical = Object.entries(files)
    .filter(([rel]) => rel !== "manifest.json")
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([rel, body]) => [rel, body.replace(/\r\n/g, "\n")]);
  const payload = JSON.stringify(canonical);
  return fnvHash32(payload, 0x811c9dc5) + fnvHash32(payload, 0x9e3779b9);
}

export async function seedNotepadProIfMissing(): Promise<ToolManifest | null> {
  return seedStarterApp("notepad-pro");
}

export async function seedDefaultStudioAppsIfMissing(): Promise<ToolManifest[]> {
  const results = await Promise.all(
    DEFAULT_SEEDED_APPS.map((appId) => seedStarterApp(appId).catch(() => null)),
  );
  return results.filter((item): item is ToolManifest => item !== null);
}
