/**
 * Complete AutoLang standard library declarations derived from the official
 * autolang.vercel.app Language Guide (26 pages) and AI Reference.
 * Registered as virtual modules in `WorkspaceIndexer` so IntelliSense, hover,
 * signature help, and auto-import work out of the box.
 */

export interface StdlibModuleSpec {
  id: string;
  autoImport: boolean;
  source: string;
}

export const GLOBAL_STDLIB_SOURCE = `
// Current source line number (compile-time magic constant)
val __LINE__: Int = 0
// Current source file path (compile-time magic constant)
val __FILE__: String = ""
// Current enclosing function name (compile-time magic constant)
val __FUNC__: String = ""
// Current enclosing class name (compile-time magic constant)
val __CLASS__: String = ""

// Print value followed by newline
fun println(value: Any?): Void {}
// Print value without newline
fun print(value: Any?): Void {}
// Assert condition is true
fun assert(condition: Bool, message: String = ""): Void {}
// Return minimum of values
fun minOf(a: Float, b: Float): Float { return a }
// Return maximum of values
fun maxOf(a: Float, b: Float): Float { return a }
// Clamp value into [min, max]
fun clamp(value: Float, min: Float, max: Float): Float { return value }
// Require argument precondition
fun require(condition: Bool, message: String = ""): Void {}
// Check state precondition
fun check(condition: Bool, message: String = ""): Void {}
// Require value is non-null
fun requireNotNull(value: Any?, message: String = ""): Any { return value }
// Measure block execution time in milliseconds
fun measureTimeMillis(block: () -> Void): Int { return 0 }
// Pause execution for milliseconds
fun sleep(milliseconds: Int): Void {}
// Return numeric runtime type identifier
fun getClassId(typeName: Any): Int { return 0 }

// Collection factories
fun listOf(): Array<Any> { return [] }
fun arrayOf(): Array<Any> { return [] }
fun mutableListOf(): Array<Any> { return [] }
fun emptyList(): Array<Any> { return [] }
fun setOf(): Set<Any> { return Set() }
fun mutableSetOf(): Set<Any> { return Set() }
fun mapOf(): Map<Any, Any> { return Map() }
fun mutableMapOf(): Map<Any, Any> { return Map() }
fun buildList(block: () -> Void): Array<Any> { return [] }
fun buildMap(block: () -> Void): Map<Any, Any> { return Map() }
fun buildSet(block: () -> Void): Set<Any> { return Set() }

class Char {
    fun isLetter(): Bool { return false }
    fun isDigit(): Bool { return false }
    fun isLetterOrDigit(): Bool { return false }
}

class Pair(
    val first: Any,
    val second: Any
)

class MapEntry(
    val key: Any,
    val value: Any
)

class StringBuilder {
    fun append(value: Any?): StringBuilder { return this }
    fun appendLine(value: Any? = ""): StringBuilder { return this }
    fun appendRange(value: String, startIndex: Int, endIndex: Int): StringBuilder { return this }
    fun toString(): String { return "" }
}

class String {
    val length: Int = 0
    fun size(): Int { return 0 }
    fun isEmpty(): Bool { return false }
    fun get(index: Int): String { return "" }
    fun charAt(index: Int): Char { return Char() }
    fun first(): Char { return Char() }
    fun last(): Char { return Char() }
    fun contains(sub: String, ignoreCase: Bool = false): Bool { return false }
    fun indexOf(sub: String): Int { return -1 }
    fun lastIndexOf(sub: String): Int { return -1 }
    fun startsWith(prefix: String): Bool { return false }
    fun endsWith(suffix: String): Bool { return false }
    fun substr(start: Int, len: Int = 0): String { return "" }
    fun trim(): String { return "" }
    fun removePrefix(prefix: String): String { return "" }
    fun take(n: Int): String { return "" }
    fun takeLast(n: Int): String { return "" }
    fun replace(oldValue: String, newValue: String): String { return "" }
    fun split(delimiter: String): Array<String> { return [] }
    fun toLowerCase(): String { return "" }
    fun toUpperCase(): String { return "" }
    fun all(predicate: (Char) -> Bool): Bool { return false }
    fun filter(predicate: (Char) -> Bool): String { return "" }
    fun count(predicate: (Char) -> Bool): Int { return 0 }
    fun toInt(): Int { return 0 }
    fun toFloat(): Float { return 0.0 }
    fun toBytes(): Bytes { return Bytes() }
    fun encodeToByteArray(): Bytes { return Bytes() }
    fun toRegex(): Regex { return Regex("") }
    fun matches(regex: Regex): Bool { return false }
    fun parseJson(): Json { return Json.emptyObject() }
    fun decodeJson(): Any { return "" }
    fun decodeJsonArray(): Array<Any> { return [] }
}

class Array {
    val size: Int = 0
    fun size(): Int { return 0 }
    fun isEmpty(): Bool { return false }
    fun get(index: Int): Any { return 0 }
    fun set(index: Int, value: Any): Void {}
    fun contains(element: Any): Bool { return false }
    fun indexOf(element: Any): Int { return -1 }
    fun count(element: Any): Int { return 0 }
    fun reserve(capacity: Int): Void {}
    fun withIndex(): Array<Pair> { return [] }
    fun add(element: Any): Void {}
    fun insert(index: Int, element: Any): Void {}
    fun remove(element: Any): Bool { return false }
    fun removeAt(index: Int): Any { return 0 }
    fun pop(): Any? { return null }
    fun shift(): Any? { return null }
    fun unshift(element: Any): Void {}
    fun clear(): Void {}
    fun extend(other: Array<Any>): Void {}
    fun sort(comparator: Any? = null): Void {}
    fun concat(other: Array<Any>): Array<Any> { return [] }
    fun slice(from: Int, to: Int): Array<Any> { return [] }
    fun flat(): Array<Any> { return [] }
    fun flatMap(transform: Any): Array<Any> { return [] }
    fun distinct(): Array<Any> { return [] }
    fun forEach(action: Any): Void {}
    fun filter(predicate: Any): Array<Any> { return [] }
    fun map(transform: Any): Array<Any> { return [] }
    fun fold(initial: Any, operation: Any): Any { return initial }
    fun scan(initial: Any, operation: Any): Array<Any> { return [] }
    fun sum(): Float { return 0.0 }
    fun findIndex(predicate: Any): Int { return -1 }
    fun some(predicate: Any): Bool { return false }
    fun every(predicate: Any): Bool { return false }
    fun chunked(size: Int): Array<Any> { return [] }
    fun windowed(size: Int, step: Int = 1, partialWindows: Bool = false): Array<Any> { return [] }
    fun zip(other: Array<Any>): Array<Pair> { return [] }
    fun toSet(): Set<Any> { return Set() }
    fun toString(): String { return "" }
}

class Set {
    val size: Int = 0
    fun size(): Int { return 0 }
    fun isEmpty(): Bool { return false }
    fun contains(element: Any): Bool { return false }
    fun add(element: Any): Bool { return false }
    fun remove(element: Any): Bool { return false }
    fun clear(): Void {}
    fun issuperset(other: Set<Any>): Bool { return false }
    fun union(other: Set<Any>): Set<Any> { return this }
    fun intersect(other: Set<Any>): Set<Any> { return this }
    fun difference(other: Set<Any>): Set<Any> { return this }
    fun forEach(action: Any): Void {}
    fun toArray(): Array<Any> { return [] }
    fun toString(): String { return "" }
}

class Map {
    val size: Int = 0
    fun size(): Int { return 0 }
    fun isEmpty(): Bool { return false }
    fun containsKey(key: Any): Bool { return false }
    fun containsValue(value: Any): Bool { return false }
    fun get(key: Any, defaultValue: Any? = null): Any? { return null }
    fun getOrDefault(key: Any, defaultValue: Any): Any { return defaultValue }
    fun getOrPut(key: Any, defaultValue: () -> Any): Any { return "" }
    fun set(key: Any, value: Any): Void {}
    fun put(key: Any, value: Any): Any? { return null }
    fun update(other: Map<Any, Any>): Void {}
    fun remove(key: Any): Any? { return null }
    fun clear(): Void {}
    fun keys(): Array<Any> { return [] }
    fun values(): Array<Any> { return [] }
    fun items(): Array<MapEntry> { return [] }
    fun forEach(action: Any): Void {}
    fun toString(): String { return "" }
}
`;

export const STDLIB_MODULES: readonly StdlibModuleSpec[] = [
  {
    id: "std/bytes",
    autoImport: false,
    source: `
class Bytes(val initialSize: Int = 0) {
    static fun fromString(str: String): Bytes { return Bytes() }
    static fun fromHex(hex: String): Bytes { return Bytes() }
    static fun fromBase64(b64: String): Bytes { return Bytes() }
    fun size(): Int { return 0 }
    fun isEmpty(): Bool { return false }
    fun get(index: Int): Int { return 0 }
    fun set(index: Int, value: Int): Void {}
    fun append(value: Int): Void {}
    fun clear(): Void {}
    fun fill(value: Int): Void {}
    fun slice(from: Int, to: Int): Bytes { return Bytes() }
    fun copyFrom(src: Bytes, destOffset: Int, srcOffset: Int, length: Int): Void {}
    fun equals(other: Bytes): Bool { return false }
    fun indexOf(byteVal: Int, fromIndex: Int = 0): Int { return -1 }
    fun toUtf8String(): String { return "" }
    fun decodeToString(): String { return "" }
    fun toHex(): String { return "" }
    fun toBase64(): String { return "" }
    fun encodeBase64(): String { return "" }
    fun toByteArray(): Array<Int> { return [] }
    fun readInt64LE(offset: Int): Int { return 0 }
    fun writeInt64LE(offset: Int, value: Int): Void {}
    fun readInt32BE(offset: Int): Int { return 0 }
    fun writeInt32BE(offset: Int, value: Int): Void {}
    fun readFloatLE(offset: Int): Float { return 0.0 }
    fun xorWith(other: Bytes, length: Int): Bytes { return Bytes() }
}
`,
  },
  {
    id: "std/file",
    autoImport: false,
    source: `
enum FileMode {
    READ,
    WRITE,
    APPEND,
    READ_WRITE,
    WRITE_READ,
    APPEND_READ
}

class File(val path: String, val mode: FileMode = FileMode.READ) {
    static fun exists(path: String): Bool { return false }
    static fun delete(path: String): Bool { return false }
    static fun isDirectory(path: String): Bool { return false }
    static fun isFile(path: String): Bool { return false }
    static fun getSize(path: String): Int { return 0 }
    static fun getAllFiles(dirPath: String): Array<String> { return [] }
    static fun getName(path: String): String { return "" }
    static fun getExtension(path: String): String { return "" }
    static fun getParent(path: String): String { return "" }
    static fun getAbsolutePath(path: String): String { return "" }
    static fun getLastModified(path: String): Int { return 0 }
    fun readText(): String { return "" }
    fun forEachLine(action: (String) -> Void): Void {}
    fun write(text: String): Void {}
    fun seek(position: Int): Void {}
    fun close(): Void {}
}
`,
  },
  {
    id: "std/date",
    autoImport: false,
    source: `
class Date(val timestampMs: Int = 0) {
    static fun now(): Date { return Date() }
    static fun fromTimestamp(ts: Int): Date { return Date(ts) }
    static fun parse(text: String): Date { return Date() }
    static fun currentTimeMillis(): Int { return 0 }
    fun getYear(): Int { return 0 }
    fun year(): Int { return 0 }
    fun getMonth(): Int { return 0 }
    fun month(): Int { return 0 }
    fun getDay(): Int { return 0 }
    fun day(): Int { return 0 }
    fun getHours(): Int { return 0 }
    fun hour(): Int { return 0 }
    fun getMinutes(): Int { return 0 }
    fun minute(): Int { return 0 }
    fun getSeconds(): Int { return 0 }
    fun second(): Int { return 0 }
    fun getTime(): Int { return 0 }
    fun isLeapYear(): Bool { return false }
    fun copy(): Date { return Date() }
    fun addDays(days: Int): Date { return Date() }
    fun addHours(hours: Int): Date { return Date() }
    fun addMinutes(minutes: Int): Date { return Date() }
    fun addSeconds(seconds: Int): Date { return Date() }
    fun diff(other: Date): Int { return 0 }
    fun isAfter(other: Date): Bool { return false }
    fun isBefore(other: Date): Bool { return false }
    fun format(pattern: String): String { return "" }
    fun toISOString(): String { return "" }
    fun toDateString(): String { return "" }
    fun toTimeString(): String { return "" }
}
`,
  },
  {
    id: "std/math",
    autoImport: false,
    source: `
class Math {
    val PI: Float = 3.141592653589793
    val E: Float = 2.718281828459045
    static fun abs(x: Float): Float { return x }
    static fun min(a: Float, b: Float): Float { return a }
    static fun max(a: Float, b: Float): Float { return a }
    static fun sign(x: Float): Float { return 0.0 }
    static fun floor(x: Float): Float { return x }
    static fun ceil(x: Float): Float { return x }
    static fun round(x: Float): Float { return x }
    static fun roundToInt(x: Float): Int { return 0 }
    static fun trunc(x: Float): Float { return x }
    static fun pow(base: Float, exponent: Float): Float { return base }
    static fun sqrt(x: Float): Float { return x }
    static fun exp(x: Float): Float { return x }
    static fun log(x: Float): Float { return x }
    static fun sin(x: Float): Float { return x }
    static fun cos(x: Float): Float { return x }
    static fun tan(x: Float): Float { return x }
    static fun fmod(a: Float, b: Float): Float { return 0.0 }
    static fun random(min: Int = 0, max: Int = 1): Float { return 0.0 }
}
`,
  },
  {
    id: "std/regex",
    autoImport: false,
    source: `
class Regex(val patternText: String) {
    static fun compile(pattern: String): Regex { return Regex(pattern) }
    static fun isMatch(pattern: String, text: String): Bool { return false }
    static fun replace(pattern: String, text: String, replacement: String): String { return text }
    fun pattern(): String { return "" }
    fun matches(text: String): Bool { return false }
    fun isMatch(text: String): Bool { return false }
    fun containsMatchIn(text: String): Bool { return false }
    fun find(text: String): String? { return null }
    fun findAll(text: String): Array<String> { return [] }
    fun split(text: String): Array<String> { return [] }
    fun replace(text: String, replacement: String): String { return text }
}
`,
  },
  {
    id: "std/json",
    autoImport: false,
    source: `
class Json {
    static fun parse(text: String): Json { return Json() }
    static fun emptyObject(): Json { return Json() }
    static fun emptyArray(): Json { return Json() }
    static fun fromString(value: String): Json { return Json() }
    static fun fromInt(value: Int): Json { return Json() }
    static fun fromFloat(value: Float): Json { return Json() }
    static fun fromBool(value: Bool): Json { return Json() }
    static fun nullValue(): Json { return Json() }
    static fun decodeFromString(str: String): Any { return "" }
    static fun decodeArrayFromString(str: String): Array<Any> { return [] }
    static fun encodeToString(node: Any): String { return "{}" }
    fun has(key: String): Bool { return false }
    fun isObject(): Bool { return false }
    fun isArray(): Bool { return false }
    fun isString(): Bool { return false }
    fun isNumber(): Bool { return false }
    fun isBool(): Bool { return false }
    fun isNull(): Bool { return false }
    fun getSize(): Int { return 0 }
    fun get(key: String): Json { return Json() }
    fun set(key: String, value: Any): Void {}
    fun getString(key: String): String { return "" }
    fun getInt(key: String): Int { return 0 }
    fun optString(key: String, defaultValue: String = ""): String { return defaultValue }
    fun optInt(key: String, defaultValue: Int = 0): Int { return defaultValue }
    fun getAt(index: Int): Json { return Json() }
    fun add(value: Any): Void {}
    fun asString(): String { return "" }
    fun asInt(): Int { return 0 }
    fun asFloat(): Float { return 0.0 }
    fun asBool(): Bool { return false }
    fun toIntArray(): Array<Int> { return [] }
    fun toFloatArray(): Array<Float> { return [] }
    fun toStringArray(): Array<String> { return [] }
    fun toClass(): Any { return "" }
    fun decodeTo(): Any { return "" }
    fun toArrayClass(): Array<Any> { return [] }
    fun stringify(indent: Int = -1): String { return "{}" }
}
`,
  },
  {
    id: "std/http",
    autoImport: false,
    source: `
class HttpResponse(
    val status: Int,
    val ok: Bool,
    val url: String,
    val headers: Map<String, String>,
    val body: String
) {
    fun statusCode(): Int { return this.status }
    fun isOk(): Bool { return this.ok }
    fun isSuccess(): Bool { return this.ok }
    fun text(): String { return this.body }
}

@no_constructor
class Http {
    static fun get(url: String, timeoutMs: Int = 10000): HttpResponse {
        return HttpResponse(200, true, url, Map(), "")
    }
    static fun post(url: String, body: String, timeoutMs: Int = 10000): HttpResponse {
        return HttpResponse(200, true, url, Map(), "")
    }
    static fun put(url: String, body: String, timeoutMs: Int = 10000): HttpResponse {
        return HttpResponse(200, true, url, Map(), "")
    }
    static fun delete(url: String, timeoutMs: Int = 10000): HttpResponse {
        return HttpResponse(200, true, url, Map(), "")
    }
    static fun getAll(urls: Array<String>, timeoutMs: Int = 10000): Array<HttpResponse> {
        return []
    }
}
`,
  },
];
