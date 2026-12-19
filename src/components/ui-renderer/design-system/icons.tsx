"use client";

import type { CSSProperties } from "react";
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Bell,
  BookOpen,
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Code2,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  File,
  FileText,
  Filter,
  Folder,
  Globe,
  History,
  Home,
  Image as ImageIcon,
  Info,
  Layers,
  LayoutDashboard,
  Link2,
  List,
  Lock,
  Mail,
  Menu,
  MessageSquare,
  MoreHorizontal,
  MoreVertical,
  Notebook,
  Palette,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  Send,
  Settings,
  Share2,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Star,
  Tag,
  Terminal,
  Trash2,
  Upload,
  User,
  Users,
  Workflow,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";

const ICON_MAP: Record<string, LucideIcon> = {
  activity: Activity,
  alert: AlertCircle,
  "arrow-left": ArrowLeft,
  "arrow-right": ArrowRight,
  bell: Bell,
  book: BookOpen,
  calendar: Calendar,
  check: Check,
  "chevron-down": ChevronDown,
  "chevron-left": ChevronLeft,
  "chevron-right": ChevronRight,
  clock: Clock,
  code: Code2,
  copy: Copy,
  download: Download,
  edit: Edit3,
  "external-link": ExternalLink,
  eye: Eye,
  file: File,
  "file-text": FileText,
  filter: Filter,
  folder: Folder,
  globe: Globe,
  history: History,
  home: Home,
  image: ImageIcon,
  info: Info,
  layers: Layers,
  dashboard: LayoutDashboard,
  link: Link2,
  list: List,
  lock: Lock,
  mail: Mail,
  menu: Menu,
  message: MessageSquare,
  "more-horizontal": MoreHorizontal,
  "more-vertical": MoreVertical,
  notebook: Notebook,
  palette: Palette,
  play: Play,
  plus: Plus,
  refresh: RefreshCw,
  save: Save,
  search: Search,
  send: Send,
  settings: Settings,
  share: Share2,
  shield: Shield,
  sliders: SlidersHorizontal,
  sparkles: Sparkles,
  star: Star,
  tag: Tag,
  terminal: Terminal,
  trash: Trash2,
  upload: Upload,
  user: User,
  users: Users,
  workflow: Workflow,
  x: X,
  zap: Zap,
};

export function lookupIcon(name?: string): LucideIcon | null {
  if (!name) return null;
  const key = name.trim().toLowerCase();
  return ICON_MAP[key] ?? null;
}

export function RenderIcon({
  name,
  size = 15,
  color,
  label,
  className,
}: {
  name?: string;
  size?: number;
  color?: string;
  label?: string;
  className?: string;
}) {
  const Icon = lookupIcon(name);
  if (!Icon) return null;
  const style: CSSProperties | undefined = color ? { color } : undefined;
  return (
    <Icon
      size={size}
      style={style}
      className={className}
      aria-label={label || undefined}
      aria-hidden={label ? undefined : true}
    />
  );
}
