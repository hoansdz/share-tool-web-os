"use client";

import { Command, Eye, EyeOff } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { DesktopShell, type InitialUserPayload } from "./DesktopShell";
import { isValidAppId } from "@/lib/push";
import { createClient, restoreBrowserUser } from "@/utils/supabase/client";

export function LoginScreen() {
  const [user, setUser] = useState<InitialUserPayload | null>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    restoreBrowserUser().then((account) => {
      if (!active) return;
      setUser(account ? {
        id: account.id,
        email: account.email,
        name: account.user_metadata.full_name ?? account.user_metadata.name,
        role: account.app_metadata.role,
      } : null);
    }).catch(() => {
      if (!active) return;
      setFailed(true);
      setUser(null);
    });
    return () => { active = false; };
  }, []);

  if (user === undefined) {
    return <main role="status" className="os-desktop-bg grid h-dvh place-items-center">Đang khôi phục phiên…</main>;
  }
  if (user) return <DesktopShell initialUser={user} />;
  return <LoginForm failed={failed} />;
}

function LoginForm({ failed }: { failed: boolean }) {
  const [register, setRegister] = useState(false);
  const [visible, setVisible] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState(failed ? "Không thể khôi phục phiên. Hãy tải lại trang hoặc đăng nhập." : "");
  const title = register ? "Tạo tài khoản" : "Đăng nhập";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const credentials = {
      email: String(fields.get("email")).trim(),
      password: String(fields.get("password")),
    };
    setMessage("");
    setPending(true);
    try {
      const client = createClient();
      if (!client) throw new Error();
      const { data, error } = register
        ? await client.auth.signUp(credentials)
        : await client.auth.signInWithPassword(credentials);
      if (error) {
        setMessage(error.status === 429 ? "Bạn đã thử quá nhiều lần. Vui lòng thử lại sau."
          : error.code === "email_not_confirmed" ? "Hãy xác nhận email trước khi đăng nhập."
          : error.code === "invalid_credentials" ? "Email hoặc mật khẩu chưa đúng."
          : register ? "Không thể tạo tài khoản. Hãy kiểm tra email và thử mật khẩu mạnh hơn."
          : "Không thể đăng nhập. Vui lòng thử lại sau.");
      } else if (data.session) {
        // Keep only the app a notification asked to open; anything else in the address is dropped.
        const appId = new URLSearchParams(window.location.search).get("open");
        window.location.replace(isValidAppId(appId) ? `/?open=${encodeURIComponent(appId)}` : "/");
        return;
      } else {
        form.reset();
        setRegister(false);
        setVisible(false);
        setMessage("Hãy kiểm tra email để xác nhận tài khoản, sau đó đăng nhập.");
      }
    } catch {
      setMessage("Không thể kết nối tới dịch vụ tài khoản. Vui lòng thử lại.");
    }
    setPending(false);
  }

  const input = "mt-1.5 w-full rounded-xl border border-slate-300 bg-white/85 px-3 py-2.5 text-base outline-none focus:ring-2 focus:ring-blue-500";
  return (
    <main className="os-desktop-bg grid h-dvh place-items-center os-scroll overflow-auto p-5 text-slate-900">
      <form method="post" onSubmit={submit} className="relative w-full max-w-sm space-y-5 rounded-3xl border border-white bg-white/65 p-7 text-sm shadow-xl shadow-indigo-950/10 backdrop-blur-xl">
        <div className="flex items-center gap-2 font-semibold"><Command aria-hidden className="size-7 rounded-lg bg-blue-600 p-1 text-white" />WebOS</div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        <label className="block">Email
          <input className={input} type="email" name="email" autoComplete="username" required disabled={pending} />
        </label>
        <div className="relative">
          <label className="block">Mật khẩu
            <input className={input + " pr-12"} type={visible ? "text" : "password"} name="password"
              autoComplete={register ? "new-password" : "current-password"} minLength={register ? 8 : undefined}
              placeholder={register ? "Ít nhất 8 ký tự" : undefined} required disabled={pending} />
          </label>
          <button type="button" className="absolute right-0 bottom-0 p-3 text-slate-600" aria-label={visible ? "Ẩn mật khẩu" : "Hiện mật khẩu"} onClick={() => setVisible(!visible)}>
            {visible ? <EyeOff size={20} /> : <Eye size={20} />}
          </button>
        </div>
        {message && <p role="status">{message}</p>}
        <button disabled={pending} className="w-full rounded-xl bg-blue-600 py-3 font-semibold text-white hover:bg-blue-700 disabled:opacity-60">{pending ? "Đang xử lý…" : title}</button>
        <button type="button" disabled={pending} className="w-full text-blue-700 hover:underline" onClick={() => {
          setRegister(!register);
          setMessage("");
          setVisible(false);
        }}>{register ? "Đã có tài khoản? Đăng nhập" : "Chưa có tài khoản? Đăng ký"}</button>
      </form>
    </main>
  );
}
