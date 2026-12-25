import React from "react";

// Shared theme tokens for the widget library. Values fall back to sensible
// defaults when the host does not inject CSS variables, so every widget looks
// the same across Claude, ChatGPT and the local dev host.
export const T = {
  font: "var(--font-sans, system-ui, sans-serif)",
  text: "var(--color-text-primary, #0f1111)",
  textSecondary: "var(--color-text-secondary, #5a6270)",
  border: "var(--color-border-default, #e3e6ea)",
  bgSecondary: "var(--color-bg-secondary, #f5f6f7)",
  accent: "var(--color-bg-accent, #2563eb)",
  danger: "#b91c1c",
  success: "#15803d",
};

export function applyTheme(theme: string): void {
  document.documentElement.classList.toggle("dark", theme === "dark");
}

export const shellStyle: React.CSSProperties = {
  padding: 12,
  fontFamily: "var(--font-sans, system-ui, sans-serif)",
  color: "var(--color-text-primary, #0f1111)",
  background: "transparent",
};

export const inputStyle: React.CSSProperties = {
  width: "100%",
  padding: "6px 8px",
  fontSize: 13,
  border: "1px solid var(--color-border-default, #e3e6ea)",
  borderRadius: 4,
  background: "transparent",
  color: "var(--color-text-primary, #0f1111)",
  boxSizing: "border-box",
};

export const buttonStyle: React.CSSProperties = {
  padding: "8px 12px",
  fontSize: 13,
  fontWeight: 600,
  border: "none",
  borderRadius: 4,
  background: "var(--color-bg-accent, #2563eb)",
  color: "#fff",
  cursor: "pointer",
};