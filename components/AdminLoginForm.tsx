"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import styles from "@/components/admin/AdminV2Shell.module.css";

export function AdminLoginForm() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  return (
    <div className={styles.loginWrap} data-testid="admin-login-page">
      <form className={styles.loginCard} onSubmit={async (event) => {
        event.preventDefault();
        setLoading(true);
        setError("");
        const response = await fetch("/api/admin/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ password }),
        });
        const result = await response.json().catch(() => ({})) as { error?: string };
        if (!response.ok) {
          setError(result.error || "登录失败，请重试。");
          setLoading(false);
          return;
        }
        router.replace("/admin/orders");
        router.refresh();
      }}>
        <div className={styles.loginBrand}>
          <span className={styles.brandMark} aria-hidden="true">C</span>
          <div>
            <div style={{ fontSize: 16, fontWeight: 700, letterSpacing: "0.08em", color: "#132238" }}>CNFANS</div>
            <div style={{ fontSize: 11, color: "#52637a" }}>管理后台</div>
          </div>
        </div>
        <h1 className={styles.loginTitle}>管理员登录</h1>
        <p className={styles.loginDesc}>请输入管理员密码或令牌进入后台运营系统。</p>
        <label className={styles.loginField}>
          <span>管理员密码</span>
          <input
            type="password"
            autoComplete="current-password"
            data-testid="admin-password-input"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
          />
        </label>
        {error ? <p className={styles.loginError} role="alert">{error}</p> : null}
        <button className={styles.loginSubmit} type="submit" disabled={loading} data-testid="admin-login-submit">
          {loading ? "正在登录…" : "登录后台"}
        </button>
      </form>
    </div>
  );
}
