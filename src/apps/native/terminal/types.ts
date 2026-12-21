export type LineTone = "out" | "err" | "muted" | "accent" | "warn";

export interface TermLine {
  text: string;
  tone?: LineTone;
  color?: string;
  background?: string;
  partial?: boolean;
  progress?: boolean;
}

export interface AppCommand {
  appId: string;
  name: string;
}

export interface CliRequest extends AppCommand {
  args: string[];
}
