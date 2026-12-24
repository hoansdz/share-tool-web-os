import type { AppIcon } from "@/apps/registry";

export type StoreCategory = "system" | "utility" | "dev" | "fun";

export interface StoreApp {
  id: string;
  name: string;
  author: string;
  version: string;
  tagline: string;
  category: StoreCategory;
  icon: AppIcon;
  accent: string;
  available: boolean;
  builtIn: boolean;
  supportsMobile: boolean;
  badge?: string;
}

export const CATEGORIES: ReadonlyArray<{ id: StoreCategory | "all"; label: string }> = [
  { id: "all", label: "Tất cả" },
  { id: "system", label: "Hệ thống" },
  { id: "utility", label: "Tiện ích" },
  { id: "dev", label: "Phát triển" },
  { id: "fun", label: "Nhịp làm việc" },
];

export const STORE_APPS: readonly StoreApp[] = [
  {
    id: "files",
    name: "Tệp tin",
    author: "WebOS",
    version: "1.0.0",
    tagline: "Duyệt thư mục, sao chép, di chuyển và quản lý tệp",
    category: "system",
    icon: "folder",
    accent: "blue",
    available: true,
    builtIn: true,
    supportsMobile: true,
    badge: "Hệ thống",
  },
  {
    id: "editor",
    name: "Editor",
    author: "WebOS",
    version: "1.0.0",
    tagline: "Soạn thảo nhiều tab, xem Markdown, định dạng mã và tìm trong thư mục",
    category: "system",
    icon: "editor",
    accent: "violet",
    available: true,
    builtIn: true,
    supportsMobile: true,
    badge: "Hệ thống",
  },
  {
    id: "terminal",
    name: "Terminal",
    author: "WebOS",
    version: "1.0.0",
    tagline: "Thực thi dòng lệnh trực tiếp trên thư mục cá nhân",
    category: "system",
    icon: "terminal",
    accent: "green",
    available: true,
    builtIn: true,
    supportsMobile: true,
    badge: "Hệ thống",
  },
  {
    id: "app-studio",
    name: "App Studio",
    author: "WebOS",
    version: "1.0.0",
    tagline: "Soạn thảo dự án, dòng lệnh tích hợp và chạy thử ứng dụng",
    category: "dev",
    icon: "editor",
    accent: "violet",
    available: true,
    builtIn: true,
    supportsMobile: true,
    badge: "Hệ thống",
  },
  {
    id: "settings",
    name: "Cài đặt",
    author: "WebOS",
    version: "1.0.0",
    tagline: "Giao diện, không gian làm việc và phân quyền",
    category: "system",
    icon: "settings",
    accent: "slate",
    available: true,
    builtIn: true,
    supportsMobile: true,
    badge: "Hệ thống",
  },
  {
    id: "note",
    name: "Lịch & Tự động hóa",
    author: "WebOS Admin",
    version: "2.0.1",
    tagline: "Ghi chú, đặt lịch hẹn và hàng đợi tác vụ Edge Function (Thông báo, Webhook, Telegram) viết bằng Autolang",
    category: "utility",
    icon: "notebook",
    accent: "amber",
    available: true,
    builtIn: false,
    supportsMobile: true,
    badge: "Autolang",
  },
  {
    id: "calculator",
    name: "Máy tính",
    author: "WebOS Admin",
    version: "1.1.1",
    tagline: "Máy tính nhanh kèm lịch sử phép tính",
    category: "utility",
    icon: "calculator",
    accent: "slate",
    available: true,
    builtIn: false,
    supportsMobile: true,
    badge: "Autolang",
  },
  {
    id: "focus-clock",
    name: "Đồng hồ tập trung",
    author: "WebOS Admin",
    version: "1.1.1",
    tagline: "Bộ đếm Pomodoro theo phiên kèm nhật ký làm việc",
    category: "fun",
    icon: "timer",
    accent: "rose",
    available: true,
    builtIn: false,
    supportsMobile: true,
    badge: "Autolang",
  },
  {
    id: "uptime-monitor",
    name: "Uptime Monitor",
    author: "WebOS Admin",
    version: "1.0.0",
    tagline: "Quản lý, kiểm tra và giám sát trạng thái website, API và server theo chu kỳ bằng WebOS Scheduler",
    category: "dev",
    icon: "monitor",
    accent: "blue",
    available: true,
    builtIn: false,
    supportsMobile: true,
    badge: "Autolang",
  },
  {
    id: "journal",
    name: "Nhật ký",
    author: "WebOS Admin",
    version: "1.0.0",
    tagline: "Viết nhật ký mỗi ngày theo số từ tối thiểu, nhận xét, chấm điểm tham khảo và gợi ý viết lại",
    category: "utility",
    icon: "notebook",
    accent: "green",
    available: true,
    builtIn: false,
    supportsMobile: true,
    badge: "Autolang",
  },
];
